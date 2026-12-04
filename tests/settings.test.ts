import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { databaseUrl } from "../src/config.js";
import { createDatabase } from "../src/database.js";
import {
  isPrefixHelp,
  isValidPrefix,
  SettingsRepository,
} from "../src/settings.js";

const workDirectory = resolve("work");
mkdirSync(workDirectory, { recursive: true });
const testDirectory = mkdtempSync(join(workDirectory, "settings-test-"));
const url = databaseUrl(`file:${join(testDirectory, "test.db")}`);
const database = createDatabase(url);
const repository = new SettingsRepository(database);

before(() => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    },
  );
});

after(async () => {
  await database.$disconnect();
  assert.ok(testDirectory.startsWith(`${workDirectory}${sep}`));
  rmSync(testDirectory, { recursive: true, force: true });
});

test("o banco novo recebe as migrações e cada servidor começa com /ajuda", async () => {
  const settings = await repository.get("111111111111111111");
  assert.equal(settings.mode, "SLASH");
  assert.equal(settings.prefix, "!");
  assert.equal(await database.guild.count(), 1);
  assert.equal(await database.guildCommandSettings.count(), 1);
});

test("configurações são persistidas e ficam isoladas por servidor", async () => {
  await repository.setMode("111111111111111111", "BOTH");
  await repository.setPrefix("111111111111111111", "@");
  const secondConnection = createDatabase(url);
  try {
    const otherRepository = new SettingsRepository(secondConnection);
    assert.equal((await otherRepository.get("111111111111111111")).prefix, "@");
    assert.equal((await otherRepository.get("222222222222222222")).prefix, "!");
  } finally {
    await secondConnection.$disconnect();
  }
});

test("atualizações concorrentes preservam prefixo e modo", async () => {
  await Promise.all([
    repository.setPrefix("111111111111111111", "?"),
    repository.setMode("111111111111111111", "PREFIX"),
  ]);
  const settings = await repository.get("111111111111111111");
  assert.equal(settings.prefix, "?");
  assert.equal(settings.mode, "PREFIX");
});

test("primeiros acessos simultâneos criam uma configuração por servidor", async () => {
  const settings = await Promise.all(
    Array.from({ length: 8 }, () => repository.get("333333333333333333")),
  );
  assert.ok(settings.every((item) => item.mode === "SLASH"));
  assert.equal(
    await database.guildCommandSettings.count({
      where: { guildId: "333333333333333333" },
    }),
    1,
  );
});

test("chaves estrangeiras rejeitam configurações órfãs e aplicam exclusão em cascata", async () => {
  await assert.rejects(
    database.guildCommandSettings.create({
      data: { guildId: "444444444444444444" },
    }),
  );
  await repository.get("555555555555555555");
  await database.guild.delete({ where: { id: "555555555555555555" } });
  assert.equal(
    await database.guildCommandSettings.count({
      where: { guildId: "555555555555555555" },
    }),
    0,
  );
});

test("prefixos de um caractere, incluindo @ e Unicode, podem ser salvos", async () => {
  for (const prefix of ["!", "?", "@", "$", "é", "🤖"]) {
    assert.equal(isValidPrefix(prefix), true);
    assert.equal(
      (await repository.setPrefix("222222222222222222", prefix)).prefix,
      prefix,
    );
  }
});

test("prefixos inválidos são rejeitados antes de alterar o banco", async () => {
  for (const prefix of [
    "",
    "/",
    "com espaço",
    "@everyone",
    "`",
    "<@123>",
    "ab",
    "!!",
    "nimbo!",
    ".+",
    "a".repeat(13),
    "\\",
    "\u200b",
    "\u0000",
  ]) {
    assert.equal(isValidPrefix(prefix), false);
    await assert.rejects(repository.setPrefix("111111111111111111", prefix));
  }
  assert.equal((await repository.get("111111111111111111")).prefix, "?");
});

test("o comando por prefixo é literal, aceita ajuda em maiúsculas e respeita o modo", async () => {
  const settings = await repository.setPrefix("111111111111111111", "$");
  assert.equal(isPrefixHelp("$AJUDA", settings), true);
  assert.equal(isPrefixHelp("$ ajuda", settings), true);
  assert.equal(isPrefixHelp("qualquer ajuda", settings), false);
  assert.equal(isPrefixHelp("$ajuda extra", settings), false);
  assert.equal(isPrefixHelp("$ajuda", { ...settings, mode: "SLASH" }), false);
});

test("a ajuda consulta plano e configuração do servidor e respeita recurso retirado do Free", async () => {
  const guildId = "666666666666666666";
  await repository.setMode(guildId, "BOTH");
  await repository.setPrefix(guildId, "@");
  const free = await database.plan.findUniqueOrThrow({
    where: { code: "FREE" },
  });
  const current = await repository.getHelpData(guildId);
  assert.equal(current.settings.guildId, guildId);
  assert.equal(current.entitlement.premium, false);
  assert.ok(current.entitlement.features.includes("CUSTOM_PREFIX"));
  await database.planFeature.delete({
    where: {
      planId_featureCode: { planId: free.id, featureCode: "CUSTOM_PREFIX" },
    },
  });
  try {
    const restricted = await repository.getHelpData(guildId);
    assert.equal(restricted.settings.mode, "SLASH");
    assert.equal(restricted.settings.prefix, "@");
    assert.ok(!restricted.entitlement.features.includes("CUSTOM_PREFIX"));
    assert.equal((await repository.get(guildId)).mode, "BOTH");
    assert.notEqual(
      (await repository.getHelpData("777777777777777777")).settings.guildId,
      guildId,
    );
  } finally {
    await database.planFeature.create({
      data: { planId: free.id, featureCode: "CUSTOM_PREFIX" },
    });
  }
});
