import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { createPortalApp } from "../src/portal/app.js";
import { SettingsRepository } from "../src/settings.js";
import { hashPassword, newSession } from "../src/portal/auth.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, "admin-management-"));
const url = databaseUrl(`file:${join(directory, "test.sqlite")}`),
  database = createDatabase(url),
  server = createServer();
let origin = "",
  adminCookie = "",
  clientCookie = "",
  adminId = "",
  managerId = "",
  ownerId = "";
const guildId = "111111111111111111",
  otherGuild = "222222222222222222",
  ownerDiscordId = "333333333333333333";
const live = [
  {
    id: guildId,
    name: "Comunidade Aurora",
    iconUrl: null,
    members: 75,
    ownerId: ownerDiscordId,
    ownerName: "Nome público",
  },
  {
    id: otherGuild,
    name: "Criadores",
    iconUrl: null,
    members: 40,
    ownerId: "444444444444444444",
    ownerName: "Dono sem cadastro",
  },
];
const bot = {
  status: () => ({
    online: true,
    configured: true,
    name: "QA",
    latency: 20,
    uptimeSeconds: 100,
    prefixCommandsEnabled: true,
    inviteUrl: null,
  }),
  guilds: () => live,
};
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = adminCookie,
) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: cookie,
      "Content-Type": "application/json",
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
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  server.on(
    "request",
    createPortalApp({
      database,
      repository: new SettingsRepository(database),
      bot,
      origin,
      development: false,
    }),
  );
  const password = "Admin management fixture 2026";
  const admin = await request(
    "/admin/auth/setup",
    "POST",
    { name: "Administrador", email: "admin@nimbo.test", password },
    "",
  );
  adminCookie = admin.cookie;
  adminId = admin.data.user.id;
  await request("/admin/overview");
  const manager = await request("/admin/clients", "POST", {
    name: "Gerente da comunidade",
    email: "gerente@nimbo.test",
    password,
    guildIds: [guildId],
    phone: "+55 11 90000-0000",
    company: "Aurora Comunidades",
    billingEmail: "financeiro@nimbo.test",
    notes: "Contato de atendimento",
  });
  managerId = manager.data.user.id;
  clientCookie = (
    await request(
      "/client/auth/login",
      "POST",
      { email: "gerente@nimbo.test", password },
      "",
    )
  ).cookie;
  const owner = await database.user.create({
    data: {
      name: "Carolina, proprietária",
      email: null,
      discordAccount: {
        create: {
          discordId: ownerDiscordId,
          username: "carolina",
          accessToken: "fixture",
          refreshToken: "fixture",
          expiresAt: new Date(Date.now() + 3600000),
        },
      },
    },
  });
  ownerId = owner.id;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(work + sep));
  rmSync(directory, { recursive: true, force: true });
});

test("identifica o dono real do Discord sem promover gerentes a proprietários", async () => {
  const overview = (await request("/admin/overview")).data;
  const guild = overview.guilds.find((guild) => guild.id === guildId);
  assert.equal(guild.owner.discordId, ownerDiscordId);
  assert.equal(guild.owner.clientId, ownerId);
  assert.equal(guild.owner.name, "Carolina, proprietária");
  assert.equal(guild.clients[0].id, managerId);
  assert.notEqual(guild.clients[0].id, guild.owner.clientId);
  assert.equal(
    overview.guilds.find((guild) => guild.id === otherGuild).owner.clientId,
    null,
  );
  assert.equal(guild.entitlement.premium, false);
  assert.equal(
    (await database.guildProfile.findUniqueOrThrow({ where: { guildId } }))
      .name,
    "Comunidade Aurora",
  );
  const removed = live.shift()!;
  try {
    const offline = (await request("/admin/overview")).data.guilds.find(
      (guild) => guild.id === guildId,
    );
    assert.equal(offline.name, "Comunidade Aurora");
    assert.equal(offline.owner.discordId, ownerDiscordId);
    assert.equal(offline.installed, false);
  } finally {
    live.unshift(removed);
  }
});
test("clientes têm contatos normalizados e dados de identificação sem expor tokens", async () => {
  const overview = (await request("/admin/overview")).data;
  const client = overview.clients.find((client) => client.id === managerId);
  assert.equal(client.phone, "+55 11 90000-0000");
  assert.equal(client.company, "Aurora Comunidades");
  assert.equal(client.billingEmail, "financeiro@nimbo.test");
  assert.ok(client.lastLoginAt);
  assert.equal(
    overview.clients.find((client) => client.id === ownerId).discordUsername,
    "carolina",
  );
  assert.ok(!JSON.stringify(overview).includes('"accessToken"'));
  assert.ok(!JSON.stringify(overview).includes('"refreshToken"'));
  assert.deepEqual(
    (await request("/client/overview", "GET", undefined, clientCookie)).data
      .clients,
    [],
  );
  const saved = await request(`/admin/clients/${managerId}`, "PATCH", {
    name: "Gerente atualizado",
    email: "gerente@nimbo.test",
    active: true,
    guildIds: [guildId],
    phone: "",
    company: "Nova organização",
    notes: "Novo contato",
    billingEmail: "novo@nimbo.test",
  });
  assert.equal(saved.status, 200);
  const profile = await database.clientProfile.findUniqueOrThrow({
    where: { userId: managerId },
  });
  assert.equal(profile.phone, null);
  assert.equal(profile.company, "Nova organização");
  assert.equal(
    (
      await database.userBillingContact.findUniqueOrThrow({
        where: { userId: managerId },
      })
    ).email,
    "novo@nimbo.test",
  );
  assert.equal(
    (
      await request(`/admin/clients/${managerId}`, "PATCH", {
        name: "Não salvar",
        email: "gerente@nimbo.test",
        active: true,
        guildIds: [],
        notes: "a".repeat(1001),
      })
    ).status,
    400,
  );
  assert.equal(
    (await database.user.findUniqueOrThrow({ where: { id: managerId } })).name,
    "Gerente atualizado",
  );
});
test("configurações de servidor permanecem disponíveis somente para clientes", async () => {
  assert.equal(
    (
      await request(`/admin/guilds/${guildId}/settings`, "PATCH", {
        mode: "SLASH",
        prefix: "!",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/client/guilds/${guildId}/settings`,
        "PATCH",
        { mode: "SLASH", prefix: "!" },
        clientCookie,
      )
    ).status,
    200,
  );
});
test("atividade filtra, pagina e mantém o isolamento por cliente", async () => {
  await database.auditEvent.createMany({
    data: Array.from({ length: 31 }, (_, index) => ({
      userId: adminId,
      guildId: otherGuild,
      action: "COMMAND_UPDATED",
      detail: `Evento de outro servidor ${index}`,
    })),
  });
  await database.auditEvent.create({
    data: {
      userId: managerId,
      guildId,
      action: "COMMAND_UPDATED",
      detail: "Configuração Aurora",
    },
  });
  const first = await request("/admin/activity?category=servers");
  assert.equal(first.status, 200);
  assert.equal(first.data.events.length, 25);
  assert.ok(first.data.total >= 32);
  const second = await request("/admin/activity?category=servers&page=2");
  assert.ok(second.data.events.length > 0);
  assert.ok(
    !first.data.events.some((event) =>
      second.data.events.some((other) => other.id === event.id),
    ),
  );
  const search = await request("/admin/activity?q=Aurora&category=servers");
  assert.ok(
    search.data.events.some((event) => event.guildName === "Comunidade Aurora"),
  );
  const client = await request(
    "/client/activity?category=servers",
    "GET",
    undefined,
    clientCookie,
  );
  assert.equal(client.status, 200);
  assert.ok(client.data.events.every((event) => event.guildId === guildId));
  assert.equal((await request("/admin/activity?category=invalid")).status, 400);
  assert.equal((await request("/admin/activity?page=-1")).status, 400);
});
test("remoção administrativa preserva auditoria, revoga acesso e protege a própria conta", async () => {
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${adminId}`, "DELETE", {
        confirm: true,
      })
    ).status,
    409,
  );
  const passwordHash = await hashPassword("Other administrator fixture 2026"),
    session = newSession();
  const target = await database.user.create({
    data: {
      name: "Administrador temporário",
      email: "outro@nimbo.test",
      role: "ADMIN",
      adminRoleId: "administrador",
      credential: { create: { passwordHash } },
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  await database.auditEvent.create({
    data: {
      userId: target.id,
      action: "LOGIN",
      detail: "Histórico a preservar",
    },
  });
  const targetCookie = `nimbo_admin_session=${session.token}`;
  assert.equal(
    (await request("/admin/overview", "GET", undefined, targetCookie)).status,
    200,
  );
  assert.equal(
    (await request(`/admin/admin-access/accounts/${target.id}`, "DELETE", {}))
      .status,
    400,
  );
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${target.id}`, "DELETE", {
        confirm: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await database.user.findUniqueOrThrow({ where: { id: target.id } }))
      .active,
    false,
  );
  assert.equal(
    await database.webSession.count({ where: { userId: target.id } }),
    0,
  );
  assert.equal(
    await database.passwordCredential.count({ where: { userId: target.id } }),
    0,
  );
  assert.equal(
    (await request("/admin/overview", "GET", undefined, targetCookie)).status,
    401,
  );
  assert.ok(
    !(await request("/admin/admin-access")).data.admins.some(
      (admin) => admin.id === target.id,
    ),
  );
  assert.equal(
    await database.auditEvent.count({
      where: { userId: target.id, detail: "Histórico a preservar" },
    }),
    1,
  );
  assert.equal(
    await database.user.count({
      where: { role: "ADMIN", active: true, removedAt: null },
    }),
    1,
  );
  assert.equal(
    (
      await request(
        `/client/admin-access/accounts/${adminId}`,
        "DELETE",
        { confirm: true },
        clientCookie,
      )
    ).status,
    403,
  );
});

test("remoções simultâneas não eliminam todos os administradores ativos", async () => {
  const session = newSession();
  const other = await database.user.create({
    data: {
      name: "Segundo administrador",
      role: "ADMIN",
      adminRoleId: "administrador",
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  const responses = await Promise.all([
    request(`/admin/admin-access/accounts/${other.id}`, "DELETE", {
      confirm: true,
    }),
    request(
      `/admin/admin-access/accounts/${adminId}`,
      "DELETE",
      { confirm: true },
      `nimbo_admin_session=${session.token}`,
    ),
  ]);
  assert.equal(
    responses.filter((response) => response.status === 200).length,
    1,
  );
  assert.equal(
    await database.user.count({
      where: { role: "ADMIN", active: true, removedAt: null },
    }),
    1,
  );
});
