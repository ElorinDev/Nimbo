import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import Sqlite from "better-sqlite3";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import { hashPassword, newSession } from "../src/portal/auth.js";
import { AdminRoles } from "../src/portal/roles.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, "roles-test-"));
const url = databaseUrl(`file:${join(directory, "roles.db")}`),
  database = createDatabase(url),
  server = createServer();
let origin = "",
  root = "",
  rootId = "",
  support = "",
  supportId = "",
  finance = "",
  auditor = "",
  client = "",
  clientId = "",
  roleless = "",
  customId = "",
  changedMemberSession = "";
const password = "Roles fixture password 2026",
  guildId = "111111111111111111";
let updateCalls = 0;
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = root,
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
const tokenFrom = (link: string) =>
  new URLSearchParams(new URL(link).hash.split("?")[1]).get("token")!;
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  const repository = new SettingsRepository(database);
  await repository.get(guildId);
  const bot = {
    status: () => ({
      online: false,
      configured: false,
      name: "QA",
      latency: null,
      uptimeSeconds: 0,
      prefixCommandsEnabled: true,
      inviteUrl: null,
    }),
    guilds: () => [
      { id: guildId, name: "Servidor de teste", iconUrl: null, members: 3 },
    ],
  };
  const updates = {
    async status() {
      updateCalls++;
      throw new Error("Fonte fictícia indisponível");
    },
    async apply() {
      updateCalls++;
      throw new Error("Instalação fictícia indisponível");
    },
  };
  server.on(
    "request",
    createPortalApp({
      database,
      repository,
      bot,
      origin,
      development: false,
      mailer: { ready: false, async send() {} },
      updates,
    }),
  );
  const setup = await request(
    "/admin/auth/setup",
    "POST",
    { name: "Gerente", email: "manager@nimbo.test", password },
    "",
  );
  assert.equal(setup.status, 201);
  root = setup.cookie;
  rootId = setup.data.user.id;
  const passwordHash = await hashPassword(password);
  for (const adminRoleId of ["suporte", "financeiro", "auditor", null]) {
    const session = newSession();
    const user = await database.user.create({
      data: {
        name: adminRoleId ?? "Sem cargo",
        email: `${adminRoleId ?? "roleless"}@nimbo.test`,
        role: "ADMIN",
        adminRoleId,
        credential: { create: { passwordHash } },
        sessions: {
          create: { tokenHash: session.hash, expiresAt: session.expiresAt },
        },
      },
    });
    const cookie = `nimbo_admin_session=${session.token}`;
    if (adminRoleId === "suporte") {
      support = cookie;
      supportId = user.id;
    } else if (adminRoleId === "financeiro") finance = cookie;
    else if (adminRoleId === "auditor") auditor = cookie;
    else roleless = cookie;
  }
  const session = newSession();
  const customer = await database.user.create({
    data: {
      name: "Cliente",
      email: "customer@nimbo.test",
      credential: { create: { passwordHash } },
      clientProfile: { create: { phone: "1111", notes: "Original" } },
      assignments: { create: { guildId } },
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  clientId = customer.id;
  client = `nimbo_client_session=${session.token}`;
  await request("/admin/overview");
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(work + sep));
  rmSync(directory, { recursive: true, force: true });
});

test("migração preserva administradores e convites antigos em Gerência sem promover clientes", () => {
  const previous = new Sqlite(join(directory, "migration.db"));
  try {
    const migrations = readdirSync(resolve("prisma/migrations"), {
      withFileTypes: true,
    })
      .filter((item) => item.isDirectory())
      .map((item) => item.name)
      .sort();
    for (const migration of migrations.filter(
      (name) => name < "20261204190000_admin_roles",
    ))
      previous.exec(
        readFileSync(
          resolve("prisma/migrations", migration, "migration.sql"),
          "utf8",
        ),
      );
    previous.exec(
      "INSERT INTO users (id,name,role) VALUES ('old-admin','Gerente antigo','ADMIN'),('old-client','Cliente antigo','CLIENT')",
    );
    previous.exec(
      "INSERT INTO admin_access_requests (id,name,email,status) VALUES ('old-request','Convidado','old@nimbo.test','APPROVED')",
    );
    previous
      .prepare(
        "INSERT INTO admin_invites (token_hash,request_id,expires_at) VALUES (?,?,?)",
      )
      .run("a".repeat(64), "old-request", Date.now() + 3600000);
    previous.exec(
      readFileSync(
        resolve("prisma/migrations/20261204190000_admin_roles/migration.sql"),
        "utf8",
      ),
    );
    assert.equal(
      previous
        .prepare("SELECT admin_role_id AS role FROM users WHERE id='old-admin'")
        .get().role,
      "gerencia",
    );
    assert.equal(
      previous
        .prepare(
          "SELECT admin_role_id AS role FROM users WHERE id='old-client'",
        )
        .get().role,
      null,
    );
    assert.equal(
      previous.prepare("SELECT admin_role_id AS role FROM admin_invites").get()
        .role,
      "gerencia",
    );
    assert.deepEqual(previous.pragma("foreign_key_check"), []);
  } finally {
    previous.close();
  }
});

test("Gerência possui controle completo; cargos menores e clientes não gerenciam cargos", async () => {
  const session = await request("/admin/session");
  assert.equal(session.data.user.adminAccess.roleName, "Gerência");
  assert.equal(session.data.user.adminAccess.management, true);
  const roles = await request("/admin/admin-roles");
  assert.equal(roles.status, 200);
  assert.equal(roles.data.roles.length, 4);
  assert.ok(roles.data.roles.find((role) => role.id === "gerencia").protected);
  for (const cookie of [support, finance, auditor, roleless]) {
    assert.equal(
      (await request("/admin/admin-roles", "GET", undefined, cookie)).status,
      403,
    );
    assert.equal(
      (
        await request(
          "/admin/admin-roles",
          "POST",
          { name: "Invasão", permissions: [] },
          cookie,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          `/admin/admin-access/accounts/${rootId}/role`,
          "PUT",
          { adminRoleId: "suporte", confirm: true },
          cookie,
        )
      ).status,
      403,
    );
  }
  assert.equal(
    (await request("/client/admin-roles", "GET", undefined, client)).status,
    403,
  );
  assert.equal(
    (await request("/admin/admin-roles", "GET", undefined, "")).status,
    401,
  );
});

test("Suporte edita somente contatos sem mudar senha, identificação, situação ou vínculos", async () => {
  const before = await database.user.findUniqueOrThrow({
    where: { id: clientId },
    include: { credential: true, assignments: true },
  });
  const updated = await request(
    `/admin/clients/${clientId}`,
    "PATCH",
    { phone: "2222", notes: "Atendido pelo suporte" },
    support,
  );
  assert.equal(updated.status, 200);
  const after = await database.user.findUniqueOrThrow({
    where: { id: clientId },
    include: { credential: true, assignments: true, clientProfile: true },
  });
  assert.equal(after.clientProfile?.phone, "2222");
  assert.equal(after.clientProfile?.notes, "Atendido pelo suporte");
  assert.equal(after.email, before.email);
  assert.equal(after.name, before.name);
  assert.equal(after.active, before.active);
  assert.equal(after.credential?.passwordHash, before.credential?.passwordHash);
  assert.deepEqual(after.assignments, before.assignments);
  for (const body of [
    { active: false },
    { name: "Alterado" },
    { email: "other@nimbo.test" },
    { password },
    { guildIds: [] },
  ])
    assert.equal(
      (await request(`/admin/clients/${clientId}`, "PATCH", body, support))
        .status,
      403,
    );
  assert.equal(
    (
      await request(
        "/admin/clients",
        "POST",
        { name: "Novo", email: "new@nimbo.test", password },
        support,
      )
    ).status,
    403,
  );
  for (const path of [
    "/admin/billing",
    "/admin/activity",
    "/admin/admin-access",
    "/admin/updates",
  ])
    assert.equal((await request(path, "GET", undefined, support)).status, 403);
  assert.equal(updateCalls, 0);
});

test("Financeiro e Auditor recebem somente os dados das suas áreas e contas sem cargo não têm privilégios implícitos", async () => {
  const financial = await request("/admin/overview", "GET", undefined, finance);
  assert.equal(financial.status, 200);
  assert.equal(financial.data.clients.length, 0);
  assert.ok(financial.data.guilds.every((guild) => guild.clients.length === 0));
  assert.equal(financial.data.events.length, 0);
  assert.equal(
    (await request("/admin/billing", "GET", undefined, finance)).status,
    200,
  );
  assert.equal(
    (await request("/admin/activity", "GET", undefined, finance)).status,
    403,
  );
  const audit = await request("/admin/overview", "GET", undefined, auditor);
  assert.equal(audit.data.clients.length, 0);
  assert.equal(audit.data.guilds.length, 0);
  assert.ok(audit.data.events.length > 0);
  assert.equal(
    (await request("/admin/activity", "GET", undefined, auditor)).status,
    200,
  );
  assert.equal(
    (await request("/admin/billing", "GET", undefined, auditor)).status,
    403,
  );
  const noRole = await request("/admin/session", "GET", undefined, roleless);
  assert.deepEqual(noRole.data.user.adminAccess.permissions, []);
  for (const path of [
    "/admin/billing",
    "/admin/activity",
    "/admin/admin-access",
    "/admin/updates",
  ])
    assert.equal((await request(path, "GET", undefined, roleless)).status, 403);
});

test("Gerência cria cargos personalizados, preserva o próprio cargo e impede permissões de gestão delegadas", async () => {
  for (const permissions of [["UNKNOWN"], ["ROLES_MANAGE"], ["TEAM_MANAGE"]])
    assert.equal(
      (
        await request("/admin/admin-roles", "POST", {
          name: "Inválido",
          permissions,
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await request("/admin/admin-roles", "POST", {
        name: "gerencia",
        permissions: [],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/admin/admin-roles/gerencia", "PATCH", {
        name: "Outro nome",
        permissions: [],
      })
    ).status,
    409,
  );
  assert.equal(
    (await request("/admin/admin-roles/gerencia", "DELETE", { confirm: true }))
      .status,
    409,
  );
  const created = await request("/admin/admin-roles", "POST", {
    name: "Consulta de clientes",
    description: "Apenas leitura",
    permissions: ["CLIENTS_VIEW"],
  });
  assert.equal(created.status, 201);
  customId = created.data.id;
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${supportId}/role`, "PUT", {
        adminRoleId: customId,
        confirm: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/admin/session", "GET", undefined, support)).data.user,
    null,
  );
  const login = await request(
    "/admin/auth/login",
    "POST",
    { email: "suporte@nimbo.test", password },
    "",
  );
  assert.equal(login.status, 200);
  changedMemberSession = login.cookie;
  assert.equal(login.data.user.adminAccess.roleName, "Consulta de clientes");
  assert.equal(
    (
      await request(
        `/admin/clients/${clientId}`,
        "PATCH",
        { notes: "Proibido" },
        changedMemberSession,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/admin/admin-roles/${customId}`, "PATCH", {
        name: "Consulta de clientes",
        description: "Atendimento",
        permissions: ["CLIENTS_EDIT"],
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(
        `/admin/clients/${clientId}`,
        "PATCH",
        { notes: "Agora permitido" },
        changedMemberSession,
      )
    ).status,
    200,
  );
  const current = await request(
    "/admin/session",
    "GET",
    undefined,
    changedMemberSession,
  );
  assert.ok(current.data.user.adminAccess.permissions.includes("CLIENTS_VIEW"));
  assert.ok(current.data.user.adminAccess.permissions.includes("CLIENTS_EDIT"));
  assert.equal(
    (
      await request(`/admin/admin-roles/${customId}`, "DELETE", {
        confirm: true,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${rootId}/role`, "PUT", {
        adminRoleId: "suporte",
        confirm: true,
      })
    ).status,
    409,
  );
});

test("o convite aplica o cargo escolhido no cadastro e ignora tentativas de promoção no formulário", async () => {
  const invite = await request("/admin/admin-access/invites", "POST", {
    name: "Convidado Financeiro",
    email: "invited-finance@nimbo.test",
    adminRoleId: "financeiro",
    confirm: true,
  });
  assert.equal(invite.status, 201);
  assert.equal(invite.data.adminRoleName, "Financeiro");
  const registered = await request(
    "/admin/auth/register",
    "POST",
    {
      token: tokenFrom(invite.data.url),
      name: "Convidado",
      password,
      adminRoleId: "gerencia",
    },
    "",
  );
  assert.equal(registered.status, 201);
  const member = await database.user.findUniqueOrThrow({
    where: { email: "invited-finance@nimbo.test" },
  });
  assert.equal(member.adminRoleId, "financeiro");
  const login = await request(
    "/admin/auth/login",
    "POST",
    { email: member.email, password },
    "",
  );
  assert.equal(login.data.user.adminAccess.management, false);
  assert.equal(
    (await request("/admin/admin-roles", "GET", undefined, login.cookie))
      .status,
    403,
  );
  assert.equal(
    (
      await request("/admin/admin-access/invites", "POST", {
        name: "Sem cargo",
        email: "invalid-role@nimbo.test",
        adminRoleId: "does-not-exist",
        confirm: true,
      })
    ).status,
    400,
  );
  assert.equal(
    await database.adminAccessRequest.count({
      where: { email: "invalid-role@nimbo.test" },
    }),
    0,
  );
});

test("cargos com convites válidos não são excluídos; a exclusão sem uso preserva o histórico", async () => {
  const created = await request("/admin/admin-roles", "POST", {
    name: "Cargo temporário",
    permissions: ["ACTIVITY_VIEW"],
  });
  const id = created.data.id;
  const invite = await request("/admin/admin-access/invites", "POST", {
    name: "Temporário",
    email: "temporary-role@nimbo.test",
    adminRoleId: id,
    confirm: true,
  });
  assert.equal(invite.status, 201);
  assert.equal(
    (await request(`/admin/admin-roles/${id}`, "DELETE", { confirm: true }))
      .status,
    409,
  );
  await request(`/admin/admin-access/${invite.data.requestId}/revoke`, "POST", {
    confirm: true,
  });
  assert.equal(
    (await request(`/admin/admin-roles/${id}`, "DELETE", { confirm: true }))
      .status,
    200,
  );
  assert.equal(
    (await database.adminRole.findUniqueOrThrow({ where: { id } })).active,
    false,
  );
  assert.equal(
    (
      await request(
        `/admin/admin-access/${invite.data.requestId}/approve`,
        "POST",
        { adminRoleId: id },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        `/admin/admin-access/${invite.data.requestId}/approve`,
        "POST",
        { adminRoleId: "suporte" },
      )
    ).status,
    200,
  );
});

test("permissões de consulta não autorizam mutações, rotas novas ou histórico de outras áreas", async () => {
  const created = await request("/admin/admin-roles", "POST", {
    name: "Leitura operacional",
    permissions: ["BILLING_VIEW", "UPDATES_VIEW", "TEAM_VIEW"],
  });
  assert.equal(created.status, 201);
  const session = newSession();
  const reader = await database.user.create({
    data: {
      name: "Leitor",
      email: "reader@nimbo.test",
      role: "ADMIN",
      adminRoleId: created.data.id,
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  const cookie = `nimbo_admin_session=${session.token}`;
  assert.equal(
    (await request("/admin/billing", "GET", undefined, cookie)).status,
    200,
  );
  for (const [path, method] of [
    ["/admin/billing/plans", "POST"],
    ["/admin/billing/plans/unknown", "PATCH"],
    ["/admin/billing/subscriptions/unknown/cancel", "POST"],
    ["/admin/billing/subscriptions/unknown/sync", "POST"],
    ["/admin/updates/apply", "POST"],
    ["/admin/updates/future-action", "POST"],
    ["/admin/auth/future-action", "POST"],
  ])
    assert.equal((await request(path!, method!, {}, cookie)).status, 403);
  assert.equal(
    (await request("/admin/admin-access", "GET", undefined, cookie)).status,
    200,
  );
  const detail = await request(
    `/admin/admin-access/accounts/${rootId}`,
    "GET",
    undefined,
    cookie,
  );
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.data.events, []);
  assert.equal(
    (
      await request(
        "/admin/account",
        "PATCH",
        {
          name: "Leitor",
          email: reader.email,
          adminRoleId: "gerencia",
          role: "ADMIN",
        },
        cookie,
      )
    ).status,
    200,
  );
  assert.equal(
    (await database.user.findUniqueOrThrow({ where: { id: reader.id } }))
      .adminRoleId,
    created.data.id,
  );
});

test("alterações simultâneas de cargo e suspensão preservam a última Gerência, mesmo com outros administradores ativos", async () => {
  const session = newSession();
  const second = await database.user.create({
    data: {
      name: "Segundo gerente",
      role: "ADMIN",
      adminRoleId: "gerencia",
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  const results = await Promise.all([
    request(`/admin/admin-access/accounts/${second.id}/role`, "PUT", {
      adminRoleId: "suporte",
      confirm: true,
    }),
    request(
      `/admin/admin-access/accounts/${rootId}`,
      "PATCH",
      { active: false, confirm: true },
      `nimbo_admin_session=${session.token}`,
    ),
  ]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(
    await database.user.count({
      where: {
        role: "ADMIN",
        active: true,
        removedAt: null,
        adminRole: { code: "GERENCIA", active: true },
      },
    }),
    1,
  );
  assert.ok(
    (await database.user.count({
      where: { role: "ADMIN", active: true, adminRoleId: { not: "gerencia" } },
    })) > 1,
  );
});
