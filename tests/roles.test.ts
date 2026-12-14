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
import { adminPermissions } from "../src/admin-permissions.js";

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
  operations = "",
  operationsId = "",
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
    { name: "Administrador", email: "admin@nimbo.test", password },
    "",
  );
  assert.equal(setup.status, 201);
  root = setup.cookie;
  rootId = setup.data.user.id;
  const passwordHash = await hashPassword(password);
  for (const adminRoleId of [
    "gerencia",
    "suporte",
    "financeiro",
    "auditor",
    null,
  ]) {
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
    if (adminRoleId === "gerencia") {
      operations = cookie;
      operationsId = user.id;
    } else if (adminRoleId === "suporte") {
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

test("migrações preservam o controle completo em Administrador, separam Gerência e não promovem clientes", () => {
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
    previous.exec(
      "INSERT INTO users (id,name,role,admin_role_id) VALUES ('existing-support','Suporte existente','ADMIN','suporte')",
    );
    previous.exec(
      readFileSync(
        resolve(
          "prisma/migrations/20261204210000_split_admin_roles/migration.sql",
        ),
        "utf8",
      ),
    );
    assert.equal(
      previous
        .prepare("SELECT admin_role_id AS role FROM users WHERE id='old-admin'")
        .get().role,
      "administrador",
    );
    assert.equal(
      previous.prepare("SELECT admin_role_id AS role FROM admin_invites").get()
        .role,
      "administrador",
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
      previous
        .prepare(
          "SELECT admin_role_id AS role FROM users WHERE id='existing-support'",
        )
        .get().role,
      "suporte",
    );
    previous.exec(
      readFileSync(
        resolve(
          "prisma/migrations/20261204220000_customer_support/migration.sql",
        ),
        "utf8",
      ),
    );
    const permissions = (id: string) =>
      previous
        .prepare(
          "SELECT permission_code AS code FROM admin_role_permissions WHERE role_id=? ORDER BY code",
        )
        .all(id)
        .map((row) => row.code);
    previous.exec(
      readFileSync(
        resolve(
          "prisma/migrations/20261205150000_premium_recovery/migration.sql",
        ),
        "utf8",
      ),
    );
    assert.deepEqual(
      permissions("administrador"),
      adminPermissions.map((item) => item.code).sort(),
    );
    assert.deepEqual(
      permissions("gerencia"),
      adminPermissions
        .filter((item) => !("administratorOnly" in item))
        .map((item) => item.code)
        .sort(),
    );
    assert.deepEqual(previous.pragma("foreign_key_check"), []);
  } finally {
    previous.close();
  }
});

test("Administrador possui controle completo; cargos menores e clientes não gerenciam cargos", async () => {
  const session = await request("/admin/session");
  assert.equal(session.data.user.adminAccess.roleName, "Administrador");
  assert.equal(session.data.user.adminAccess.fullAccess, true);
  const roles = await request("/admin/admin-roles");
  assert.equal(roles.status, 200);
  assert.equal(roles.data.roles.length, 5);
  assert.ok(
    roles.data.roles.find((role) => role.id === "administrador").protected,
  );
  assert.equal(
    roles.data.roles.find((role) => role.id === "gerencia").protected,
    false,
  );
  for (const cookie of [operations, support, finance, auditor, roleless]) {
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

test("Gerência gerencia clientes e planos, consulta a equipe e não altera cargos, acessos ou versões", async () => {
  const overview = await request(
    "/admin/overview",
    "GET",
    undefined,
    operations,
  );
  const access = overview.data.user.adminAccess;
  assert.equal(access.roleName, "Gerência");
  assert.equal(access.fullAccess, false);
  assert.deepEqual(
    [...access.permissions].sort(),
    adminPermissions
      .filter((item) => !("administratorOnly" in item))
      .map((item) => item.code)
      .sort(),
  );
  assert.ok(overview.data.clients.length > 0);
  assert.ok(overview.data.guilds.length > 0);
  assert.ok(overview.data.events.length > 0);
  const created = await request(
    "/admin/clients",
    "POST",
    {
      name: "Cliente operacional",
      email: "operational-customer@nimbo.test",
      password,
      guildIds: [guildId],
    },
    operations,
  );
  assert.equal(created.status, 201);
  assert.equal(
    (
      await request(
        `/admin/clients/${created.data.user.id}`,
        "PATCH",
        { name: "Cliente revisado", phone: "3333", active: false },
        operations,
      )
    ).status,
    200,
  );
  const plan = await request(
    "/admin/billing/plans",
    "POST",
    {
      name: "Plano operacional",
      description: "Criado pela Gerência",
      active: true,
      features: [],
      amountCents: 1,
      everyMonths: 1,
    },
    operations,
  );
  assert.equal(plan.status, 201);
  assert.equal(
    (
      await request(
        `/admin/billing/plans/${plan.data.id}`,
        "PATCH",
        {
          name: "Plano revisado",
          description: "Ajustado pela Gerência",
          active: true,
          features: [],
          amountCents: 2,
          everyMonths: 1,
        },
        operations,
      )
    ).status,
    200,
  );
  assert.equal(
    (await request("/admin/activity", "GET", undefined, operations)).status,
    200,
  );
  const team = await request(
    "/admin/admin-access",
    "GET",
    undefined,
    operations,
  );
  assert.equal(team.status, 200);
  assert.deepEqual(team.data.assignableRoles, []);
  assert.equal(team.data.administratorCount, 1);
  assert.equal(
    team.data.admins.find((member) => member.id === operationsId).fullAccess,
    false,
  );
  for (const [path, method, body] of [
    [
      "/admin/admin-access/invites",
      "POST",
      {
        name: "Sem autorização",
        email: "forbidden-invite@nimbo.test",
        adminRoleId: "administrador",
        confirm: true,
      },
    ],
    [
      `/admin/admin-access/accounts/${rootId}`,
      "PATCH",
      { active: false, confirm: true },
    ],
    [`/admin/admin-access/accounts/${supportId}`, "DELETE", { confirm: true }],
    [
      `/admin/admin-access/accounts/${operationsId}/role`,
      "PUT",
      { adminRoleId: "administrador", confirm: true },
    ],
    [
      "/admin/admin-roles/gerencia",
      "PATCH",
      { name: "Gerência", permissions: ["TEAM_MANAGE"] },
    ],
    ["/admin/updates/apply", "POST", { version: "v0.8.0", confirm: true }],
  ] as const)
    assert.equal((await request(path, method, body, operations)).status, 403);
  assert.equal(updateCalls, 0);
  assert.equal(
    await database.adminAccessRequest.count({
      where: { email: "forbidden-invite@nimbo.test" },
    }),
    0,
  );
  assert.equal(
    (await database.user.findUniqueOrThrow({ where: { id: operationsId } }))
      .adminRoleId,
    "gerencia",
  );
});

test("Administrador edita Gerência sem promover o cargo e permissões exclusivas são filtradas mesmo se inseridas no banco", async () => {
  const permitted = adminPermissions
    .filter((item) => !("administratorOnly" in item))
    .map((item) => item.code);
  assert.equal(
    (
      await request("/admin/admin-roles/gerencia", "PATCH", {
        name: "Gerência",
        description: "Gestão operacional",
        permissions: permitted,
        code: "ADMINISTRADOR",
      })
    ).status,
    200,
  );
  assert.equal(
    (await database.adminRole.findUniqueOrThrow({ where: { id: "gerencia" } }))
      .code,
    "GERENCIA",
  );
  await database.adminRolePermission.createMany({
    data: ["TEAM_MANAGE", "ROLES_MANAGE", "UPDATES_APPLY"].map(
      (permissionCode) => ({ roleId: "gerencia", permissionCode }),
    ),
  });
  try {
    const session = await request(
      "/admin/session",
      "GET",
      undefined,
      operations,
    );
    assert.equal(session.data.user.adminAccess.fullAccess, false);
    assert.deepEqual(
      [...session.data.user.adminAccess.permissions].sort(),
      [...permitted].sort(),
    );
    assert.equal(
      (await request("/admin/admin-roles", "GET", undefined, operations))
        .status,
      403,
    );
    assert.equal(
      (
        await request(
          "/admin/updates/apply",
          "POST",
          { confirm: true },
          operations,
        )
      ).status,
      403,
    );
  } finally {
    await database.adminRolePermission.deleteMany({
      where: {
        roleId: "gerencia",
        permissionCode: {
          in: ["TEAM_MANAGE", "ROLES_MANAGE", "UPDATES_APPLY"],
        },
      },
    });
  }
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

test("Administrador cria cargos personalizados, preserva o próprio cargo e impede permissões exclusivas delegadas", async () => {
  for (const permissions of [
    ["UNKNOWN"],
    ["ROLES_MANAGE"],
    ["TEAM_MANAGE"],
    ["UPDATES_APPLY"],
  ])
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
        name: "administrador",
        permissions: [],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/admin/admin-roles/administrador", "PATCH", {
        name: "Outro nome",
        permissions: [],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request("/admin/admin-roles/administrador", "DELETE", {
        confirm: true,
      })
    ).status,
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
      adminRoleId: "administrador",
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
  assert.equal(login.data.user.adminAccess.fullAccess, false);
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
    ["/admin/billing/plans/nimbo-free/commands", "PATCH"],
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
          adminRoleId: "administrador",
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

test("alterações simultâneas de cargo e suspensão preservam o último Administrador, mesmo com outros administradores ativos", async () => {
  const session = newSession();
  const second = await database.user.create({
    data: {
      name: "Segundo administrador",
      role: "ADMIN",
      adminRoleId: "administrador",
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  const results = await Promise.all([
    request(`/admin/admin-access/accounts/${second.id}/role`, "PUT", {
      adminRoleId: "gerencia",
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
        adminRole: { code: "ADMINISTRADOR", active: true },
      },
    }),
    1,
  );
  assert.ok(
    (await database.user.count({
      where: {
        role: "ADMIN",
        active: true,
        adminRoleId: { not: "administrador" },
      },
    })) > 1,
  );
});
