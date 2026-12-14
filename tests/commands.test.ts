import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { resolve, join } from "node:path";
import DB from "better-sqlite3";
import { Collection, ChannelType, PermissionFlagsBits as P } from "discord.js";
import { commandDefinitions, syncCommands } from "../src/commands.js";
import { commandCatalog, missingFeatures } from "../src/command-catalog.js";
import { SettingsRepository } from "../src/settings.js";
import { createDatabase } from "../src/database.js";
import { config, createRule } from "../src/community/config.js";
import { record, total } from "../src/community/ledger.js";
import {
  directInteraction,
  prefixRequest,
  prefixCommand,
  checkCommand,
} from "../src/community/direct.js";
import {
  fingerprint,
  assertPreserved,
} from "../scripts/discloud/persistence.mjs";

mkdirSync("work", { recursive: true });
const home = mkdtempSync(resolve("work/direct-test-"));
const file = join(home, "fixture.db");
const db = createDatabase("file:" + file);
const repo = new SettingsRepository(db);
const guildId = "111111111111111111",
  user = "222222222222222222",
  other = "333333333333333333",
  channelId = "444444444444444444";
const channel = {
  id: channelId,
  guildId,
  type: ChannelType.GuildText,
  name: "teste",
  viewable: true,
  permissionsFor: () => ({ has: () => true }),
};
const guild: any = {
  id: guildId,
  name: "Teste",
  createdTimestamp: 1,
  memberCount: 3,
  members: {
    me: {},
    fetch: async ({ user: id }: any) => ({
      id,
      displayName: "Membro",
      displayAvatarURL: () => "https://example.com/a.png",
      user: {
        id,
        fetch: async () => ({
          id,
          createdTimestamp: 10,
          bannerURL: () => null,
        }),
      },
      permissions: { has: () => true },
    }),
  },
  channels: { cache: new Collection([[channelId, channel]]) },
  roles: { cache: new Collection() },
};
let sequence = 0;
async function call(
  name: string,
  overrides: any = {},
  params: Record<string, unknown> = {},
) {
  let response: any;
  const i: any = {
    id: String(++sequence),
    guildId,
    channelId,
    channel,
    guild,
    user: { id: user, username: "Teste" },
    member: { displayName: "Teste", permissions: { has: () => true } },
    client: {
      user: { displayAvatarURL: () => "https://example.com/nimbo.png" },
    },
    memberPermissions: { has: () => true },
    commandName: name,
    inCachedGuild: () => true,
    isChatInputCommand: () => !!name,
    isButton: () => !name,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    options: {
      getUser: () => null,
      getInteger: (k: string) => params[k],
      getString: (k: string) => params[k],
    },
    deferReply: async () => {
      i.deferred = true;
    },
    reply: async (r: any) => {
      response = r;
    },
    editReply: async (r: any) => {
      response = typeof r === "string" ? { content: r } : r;
    },
    showModal: async (m: any) => {
      response = m.toJSON();
    },
    ...overrides,
  };
  await directInteraction(i, repo, true);
  return response;
}
const toggle = async (command: string, blocked = true) => {
  const data = { planId: "nimbo-free", command };
  if (blocked) await db.planCommandBlock.create({ data });
  else await db.planCommandBlock.delete({ where: { planId_command: data } });
};
before(async () => {
  const sql = new DB(file);
  const dirs = readdirSync("prisma/migrations")
    .filter((d) => /^\d/.test(d))
    .sort();
  const migrate = (dir: string) =>
    sql.exec(
      readFileSync(join("prisma/migrations", dir, "migration.sql"), "utf8"),
    );
  const index = dirs.findIndex((d) => d.endsWith("_plan_commands"));
  dirs.slice(0, index).forEach(migrate);
  const old = fingerprint(file);
  dirs.slice(index).forEach(migrate);
  assertPreserved(file, old);
  assert.deepEqual(sql.pragma("foreign_key_check"), []);
  sql.close();
  await repo.get(guildId);
});
after(async () => {
  await db.$disconnect();
  rmSync(home, { recursive: true, force: true });
});

test("23 comandos válidos, escopo e sincronização sem sobrescrever outros comandos", async () => {
  const defs = commandDefinitions();
  assert.equal(new Set(defs.map((d) => d.name)).size, 23);
  assert.ok(defs.every((d) => d.contexts?.length === 1 && d.contexts[0] === 0));
  assert.ok(commandDefinitions(true).every((d) => !("contexts" in d)));
  const sent: any[] = [{ type: 1, name: "externo" }];
  const rest: any = {
    get: async () => sent,
    post: async (_: unknown, o: any) => {
      sent.push({ ...o.body, type: 1 });
    },
  };
  assert.equal((await syncCommands(rest, guildId)).changed, 23);
  assert.equal((await syncCommands(rest, guildId)).changed, 0);
  assert.equal(sent[0].name, "externo");
  assert.equal(
    defs.find((d) => d.name === "ban")?.default_member_permissions,
    P.BanMembers.toString(),
  );
  const c = await config(db, guildId);
  for (const spec of commandCatalog) {
    assert.deepEqual(missingFeatures(spec, c.plan.features), [], spec[0]);
    await checkCommand(db, c, spec[0]);
    await toggle(spec[0]);
    await assert.rejects(checkCommand(db, c, spec[0]), /desativado/);
    await toggle(spec[0], false);
  }
});
test("prefixo, convite privado, troca de modo, isolamento do plano e revalidação", async () => {
  assert.deepEqual(prefixRequest("🌱BAN <@!" + other + "> motivo", "🌱"), {
    name: "ban",
    input: other + " motivo",
  });
  assert.equal(prefixRequest("!saldoExtra", "!"), undefined);
  await createRule(db, guildId, { featureCode: "WALLET" });
  await repo.setPrefix(guildId, "!");
  await repo.setMode(guildId, "PREFIX");
  assert.match((await call("saldo")).content, /!saldo/);
  let invitation: any;
  const msg: any = {
    guildId,
    channelId,
    member: {},
    author: { id: user },
    content: "!saldo",
    id: "123",
    reply: async (v: any) => {
      invitation = v;
    },
  };
  assert.equal(await prefixCommand(msg, repo), true);
  const customId = invitation.components[0].toJSON().components[0].custom_id;
  assert.match(
    (await call("", { customId, user: { id: other } })).content,
    /outro membro/,
  );
  await toggle("saldo");
  assert.match((await call("", { customId })).content, /desativado/);
  assert.ok(!(await repo.getHelpData(guildId)).commands.includes("saldo"));
  await toggle("saldo", false);
  assert.match((await call("", { customId })).content, /expirado/);
  await prefixCommand(msg, repo);
  assert.match((await call("", { customId })).content, /Saldo/);
  await repo.setMode(guildId, "SLASH");
  assert.equal(await prefixCommand(msg, repo), false);
  assert.match((await call("saldo")).content, /Saldo/);
});
test("economia, compra bloqueada após abrir a loja, ranking e nível", async () => {
  for (const data of [
    { featureCode: "DAILY", value: 10 },
    { featureCode: "STORE", label: "Item", value: 5 },
    { featureCode: "RANK" },
    { featureCode: "LEVEL_CARD" },
  ])
    await createRule(db, guildId, data);
  assert.match((await call("daily")).content, /10/);
  assert.match((await call("daily")).content, /já registrada/);
  assert.match((await call("loja")).content, /Item/);
  const select = (await call("comprar")).components[0].toJSON().components[0];
  const click = {
    customId: select.custom_id,
    isButton: () => false,
    isStringSelectMenu: () => true,
    values: [select.options[0].value],
  };
  await toggle("comprar");
  assert.match((await call("", click)).content, /desativado/);
  assert.equal(await total(db, guildId, user, "COIN"), 10);
  await toggle("comprar", false);
  assert.match((await call("", click)).content, /5/);
  await record(db, guildId, user, "XP", 150);
  await record(db, guildId, other, "XP", 200);
  assert.match((await call("rank")).content, /2º/);
  assert.match((await call("ranking")).content, /Geral/);
  assert.equal((await call("nivel")).files.length, 1);
});
test("permissões de moderação, cota e verificação de membro", async () => {
  const denied = { memberPermissions: { has: () => false } };
  for (const name of [
    "limpar",
    "mute",
    "kick",
    "ban",
    "configurar",
    "sorteio",
    "assumir",
    "backup",
    "restaurar",
    "enquete",
  ]) {
    assert.match(
      (
        await call(name, {
          ...denied,
          options: {
            getUser: () => ({ id: other }),
            getInteger: () => 10,
            getString: () => "teste",
          },
        })
      ).content,
      /permissão do Discord/,
      name,
    );
  }
  await createRule(db, guildId, { featureCode: "CLEAN" });
  const ch = {
    isTextBased: () => true,
    bulkDelete: async (n: number) => ({ size: n }),
  };
  assert.match(
    (await call("limpar", { channel: ch }, { quantidade: 101 })).content,
    /quantidade/,
  );
  assert.match(
    (await call("limpar", { channel: ch }, { quantidade: 2 })).content,
    /2 mensagens/,
  );
  await createRule(db, guildId, { featureCode: "USER_INFO" });
  assert.match((await call("avatar")).embeds[0].image.url, /png/);
  assert.match((await call("usuario")).content, /Membro/);
  assert.ok((await call("servidor")).embeds.length);
  assert.ok((await call("configurar")).embeds.length);
});
test("eventos validam limites, ticket usa o canal e o formulário existente", async () => {
  assert.match(
    (await call("enquete", {}, { titulo: "Aprovar?", minutos: 10 })).content,
    /Evento/,
  );
  assert.match(
    (
      await call(
        "sorteio",
        {},
        { titulo: "Prêmio", minutos: 10, ganhadores: 999 },
      )
    ).content,
    /limite/,
  );
  assert.match(
    (
      await call(
        "sorteio",
        {},
        { titulo: "Prêmio", minutos: 10, ganhadores: 1 },
      )
    ).content,
    /Evento/,
  );
  assert.match((await call("ticket")).content, /canal/);
  await createRule(db, guildId, {
    featureCode: "TICKET",
    channelId,
    label: "Suporte",
  });
  const modal = await call("ticket");
  assert.match(modal.custom_id, /^community:direct:submit:/);
  await toggle("ticket");
  assert.match(
    (
      await call("", {
        customId: modal.custom_id,
        isModalSubmit: () => true,
        isButton: () => false,
      })
    ).content,
    /desativado/,
  );
  await toggle("ticket", false);
  for (const name of ["fechar", "assumir"])
    assert.match((await call(name)).content, /ticket aberto/);
});
test("backup e restauração exigem confirmação, revalidam o plano e preservam dados", async () => {
  await createRule(db, guildId, { featureCode: "BACKUP" });
  assert.match((await call("backup")).content, /criada/);
  const select = (await call("restaurar")).components[0].toJSON().components[0];
  const prompt = await call("", {
    customId: select.custom_id,
    isStringSelectMenu: () => true,
    isButton: () => false,
    values: [select.options[0].value],
  });
  const button = {
    customId: prompt.components[0].toJSON().components[0].custom_id,
    message: { id: "998877665544332211", createdTimestamp: Date.now() },
    deferUpdate: async function (this: any) {
      this.deferred = true;
    },
  };
  await toggle("restaurar");
  assert.match((await call("", button)).content, /desativado/);
  await toggle("restaurar", false);
  assert.match((await call("", button)).content, /restauradas/);
  const state = fingerprint(file);
  assert.match((await call("", button)).content, /já registrada/);
  assertPreserved(file, state);
  assert.equal(await total(db, guildId, user, "COIN"), 5);
});
