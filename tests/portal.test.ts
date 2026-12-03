import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { databaseUrl } from "../src/config.js";
import { createDatabase } from "../src/database.js";
import { createPortalApp } from "../src/portal/app.js";
import { tokenHash } from "../src/portal/auth.js";
import { SettingsRepository } from "../src/settings.js";
import type { PortalBot } from "../src/bot.js";

const workDirectory = resolve("work");
mkdirSync(workDirectory, { recursive: true });
const directory = mkdtempSync(join(workDirectory, "portal-test-"));
const url = databaseUrl(`file:${join(directory, "portal.db")}`);
const database = createDatabase(url);
const repository = new SettingsRepository(database);
const server = createServer();
let origin = "";
let adminCookie = "";
let clientCookie = "";
let clientId = "";
let adminId = "";
const firstGuild = "111111111111111111";
const secondGuild = "222222222222222222";
const password = "Fixture password 2026";
const bot: PortalBot = {
  status: () => ({
    online: true,
    configured: true,
    name: "Nimbo QA",
    latency: 30,
    uptimeSeconds: 100,
    prefixCommandsEnabled: true,
    inviteUrl: null,
  }),
  guilds: () => [
    { id: firstGuild, name: "Servidor de teste A", iconUrl: null, members: 20 },
    {
      id: secondGuild,
      name: "Servidor de teste B",
      iconUrl: null,
      members: 30,
    },
  ],
};

async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
  requestOrigin = origin,
) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: {
      Origin: requestOrigin,
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "",
  };
}

before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    },
  );
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  server.on(
    "request",
    createPortalApp({ database, repository, bot, origin, development: false }),
  );
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(`${workDirectory}${sep}`));
  rmSync(directory, { recursive: true, force: true });
});

test("o primeiro acesso cria o administrador, protege a senha e abre uma sessão", async () => {
  assert.equal((await request("/session")).data.setupRequired, true);
  const created = await request("/auth/setup", "POST", {
    name: "Administrador QA",
    email: "ADMIN@nimbo.test",
    password,
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.user.role, "ADMIN");
  assert.equal(created.data.user.email, "admin@nimbo.test");
  assert.ok(!JSON.stringify(created.data).includes(password));
  adminCookie = created.cookie;
  adminId = created.data.user.id;
  const credential = await database.passwordCredential.findUniqueOrThrow({
    where: { userId: adminId },
  });
  assert.notEqual(credential.passwordHash, password);
  assert.ok(credential.passwordHash.startsWith("scrypt:"));
  assert.equal(
    (await request("/session", "GET", undefined, adminCookie)).data.user.id,
    adminId,
  );
  assert.equal(
    (
      await request("/auth/setup", "POST", {
        name: "Outro",
        email: "other@nimbo.test",
        password,
      })
    ).status,
    409,
  );
});

test("o portal exige autenticação e rejeita alterações vindas de outra origem", async () => {
  assert.equal((await request("/overview")).status, 401);
  const attempt = await request(
    "/clients",
    "POST",
    { name: "Intruso", email: "fake@nimbo.test", password, guildIds: [] },
    adminCookie,
    "https://example.com",
  );
  assert.equal(attempt.status, 403);
  assert.equal(await database.user.count(), 1);
});

test("o portal rejeita formulários maiores que o limite com uma resposta legível", async () => {
  const result = await request("/auth/login", "POST", {
    email: "admin@nimbo.test",
    password: "a".repeat(20000),
  });
  assert.equal(result.status, 413);
  assert.equal(typeof result.data.error, "string");
});

test("a administração cadastra clientes com servidores atribuídos e papel restrito", async () => {
  const overview = await request("/overview", "GET", undefined, adminCookie);
  assert.equal(overview.status, 200);
  assert.equal(overview.data.guilds.length, 2);
  const created = await request(
    "/clients",
    "POST",
    {
      name: "Cliente QA",
      email: "client@nimbo.test",
      password,
      guildIds: [firstGuild],
      role: "ADMIN",
    },
    adminCookie,
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.user.role, "CLIENT");
  clientId = created.data.user.id;
  const login = await request("/auth/login", "POST", {
    email: "client@nimbo.test",
    password,
  });
  assert.equal(login.status, 200);
  clientCookie = login.cookie;
});

test("o cliente vê seus servidores e configura o mesmo banco consultado pelo bot", async () => {
  const overview = await request("/overview", "GET", undefined, clientCookie);
  assert.deepEqual(
    overview.data.guilds.map((guild: { id: string }) => guild.id),
    [firstGuild],
  );
  assert.deepEqual(overview.data.clients, []);
  const saved = await request(
    `/guilds/${firstGuild}/settings`,
    "PATCH",
    { mode: "PREFIX", prefix: "@" },
    clientCookie,
  );
  assert.equal(saved.status, 200);
  assert.equal((await repository.get(firstGuild)).prefix, "@");
  assert.equal((await repository.get(firstGuild)).mode, "PREFIX");
  assert.equal(
    await database.auditEvent.count({
      where: {
        userId: clientId,
        guildId: firstGuild,
        action: "COMMAND_UPDATED",
      },
    }),
    1,
  );
});

test("clientes não alteram outros servidores nem acessam operações administrativas", async () => {
  assert.equal(
    (
      await request(
        `/guilds/${secondGuild}/settings`,
        "PATCH",
        { mode: "PREFIX", prefix: "?" },
        clientCookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/clients",
        "POST",
        { name: "Outro", email: "other@nimbo.test", password, guildIds: [] },
        clientCookie,
      )
    ).status,
    403,
  );
  assert.equal((await repository.get(secondGuild)).prefix, "!");
  assert.equal(
    (
      await request(
        `/clients/${adminId}`,
        "PATCH",
        {
          name: "Alterado",
          email: "admin@nimbo.test",
          active: false,
          guildIds: [],
        },
        adminCookie,
      )
    ).status,
    404,
  );
});

test("a validação rejeita prefixos e contas inválidas sem gravação parcial", async () => {
  assert.equal(
    (
      await request(
        `/guilds/${firstGuild}/settings`,
        "PATCH",
        { mode: "BOTH", prefix: "/" },
        clientCookie,
      )
    ).status,
    400,
  );
  assert.equal((await repository.get(firstGuild)).prefix, "@");
  for (const prefix of ["@@", "nimbo!", " "]) {
    const invalid = await request(
      `/guilds/${firstGuild}/settings`,
      "PATCH",
      { mode: "PREFIX", prefix },
      clientCookie,
    );
    assert.equal(invalid.status, 400);
    assert.match(invalid.data.error, /exatamente um caractere/u);
    assert.equal((await repository.get(firstGuild)).prefix, "@");
  }
  const duplicate = await request(
    "/clients",
    "POST",
    {
      name: "Duplicado",
      email: "CLIENT@nimbo.test",
      password,
      guildIds: [secondGuild],
    },
    adminCookie,
  );
  assert.equal(duplicate.status, 409);
  assert.equal(await database.user.count(), 2);
  const invalid = await request(
    "/clients",
    "POST",
    {
      name: "Inválido",
      email: "invalid@nimbo.test",
      password,
      guildIds: ["999999999999999999"],
    },
    adminCookie,
  );
  assert.equal(invalid.status, 400);
  assert.equal(await database.user.count(), 2);
});

test("a mudança da senha exige a senha atual e revoga a sessão anterior", async () => {
  const changed = {
    name: "Cliente QA",
    email: "client@nimbo.test",
    password: "New fixture password 2026",
    currentPassword: "incorrect",
  };
  assert.equal(
    (await request("/account", "PATCH", changed, clientCookie)).status,
    400,
  );
  const saved = await request(
    "/account",
    "PATCH",
    { ...changed, currentPassword: password },
    clientCookie,
  );
  assert.equal(saved.status, 200);
  assert.ok(saved.cookie);
  assert.equal(
    (await request("/overview", "GET", undefined, clientCookie)).status,
    401,
  );
  clientCookie = saved.cookie;
  assert.equal(
    (await request("/overview", "GET", undefined, clientCookie)).status,
    200,
  );
  assert.equal(
    (
      await request("/auth/login", "POST", {
        email: "client@nimbo.test",
        password,
      })
    ).status,
    401,
  );
});

test("a administração pode suspender uma conta e revogar suas sessões", async () => {
  const saved = await request(
    `/clients/${clientId}`,
    "PATCH",
    {
      name: "Cliente QA",
      email: "client@nimbo.test",
      active: false,
      guildIds: [firstGuild],
    },
    adminCookie,
  );
  assert.equal(saved.status, 200);
  assert.equal(
    (await request("/overview", "GET", undefined, clientCookie)).status,
    401,
  );
  assert.equal(
    await database.webSession.count({ where: { userId: clientId } }),
    0,
  );
});

test("sessões expiradas são removidas e deixam de autorizar requisições", async () => {
  const token = adminCookie.split("=")[1];
  assert.ok(token);
  await database.webSession.update({
    where: { tokenHash: tokenHash(token) },
    data: { expiresAt: new Date(0) },
  });
  assert.equal(
    (await request("/overview", "GET", undefined, adminCookie)).status,
    401,
  );
  assert.equal(
    await database.webSession.count({ where: { tokenHash: tokenHash(token) } }),
    0,
  );
});
