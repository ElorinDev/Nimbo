import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import { AdminAccounts } from "../src/portal/accounts.js";
import { hashPassword, newSession, tokenHash } from "../src/portal/auth.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, "team-test-"));
const url = databaseUrl(`file:${join(directory, "team.db")}`),
  database = createDatabase(url),
  server = createServer();
let origin = "",
  cookie = "",
  clientCookie = "",
  adminId = "",
  memberId = "",
  memberCookie = "",
  removedId = "";
const password = "Team fixture password 2026";
const mailer = { ready: false, async send() {} };
let accounts: AdminAccounts;
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  session = cookie,
  requestOrigin?: string,
) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: {
      Origin: requestOrigin ?? origin,
      Cookie: session,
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
    guilds: () => [],
  };
  server.on(
    "request",
    createPortalApp({
      database,
      repository: new SettingsRepository(database),
      bot,
      origin,
      development: false,
      mailer,
    }),
  );
  accounts = new AdminAccounts(database, origin, mailer);
  const setup = await request(
    "/admin/auth/setup",
    "POST",
    { name: "Responsável", email: "root@nimbo.test", password },
    "",
  );
  assert.equal(setup.status, 201);
  cookie = setup.cookie;
  adminId = setup.data.user.id;
  const session = newSession();
  const member = await database.user.create({
    data: {
      name: "Marina Suporte",
      email: "marina@nimbo.test",
      role: "ADMIN",
      adminRoleId: "administrador",
      credential: { create: { passwordHash: await hashPassword(password) } },
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  memberId = member.id;
  memberCookie = `nimbo_admin_session=${session.token}`;
  await database.user.create({
    data: { name: "Suspenso", role: "ADMIN", active: false },
  });
  removedId = (
    await database.user.create({
      data: {
        name: "Removido",
        role: "ADMIN",
        active: false,
        removedAt: new Date(),
      },
    })
  ).id;
  const clientSession = newSession();
  await database.user.create({
    data: {
      name: "Cliente",
      sessions: {
        create: {
          tokenHash: clientSession.hash,
          expiresAt: clientSession.expiresAt,
        },
      },
    },
  });
  clientCookie = `nimbo_client_session=${clientSession.token}`;
  await database.auditEvent.createMany({
    data: [
      {
        userId: memberId,
        action: "LOGIN",
        detail: "Primeiro acesso",
        createdAt: new Date("2026-11-01T12:00:00Z"),
      },
      {
        userId: memberId,
        action: "LOGIN",
        detail: "Último acesso",
        createdAt: new Date("2026-11-02T12:00:00Z"),
      },
      {
        userId: adminId,
        action: "PLAN_UPDATED",
        detail: "Ação de outra pessoa",
      },
    ],
  });
  await database.adminAccessRequest.createMany({
    data: Array.from({ length: 14 }, (_, index) => ({
      name: `Pessoa ${index}`,
      email: `pending${index}@nimbo.test`,
    })),
  });
  for (const state of ["active", "expired", "revoked", "used"]) {
    await database.adminAccessRequest.create({
      data: {
        name: `Convite ${state}`,
        email: `${state}@nimbo.test`,
        status: state === "used" ? "REGISTERED" : "APPROVED",
        reviewedAt: new Date(),
        reviewedById: adminId,
        invite: {
          create: {
            tokenHash: tokenHash(`fixture-${state}`),
            expiresAt: new Date(
              Date.now() + (state === "expired" ? -1 : 1) * 86400000,
            ),
            usedAt: state === "used" ? new Date() : null,
            revokedAt: state === "revoked" ? new Date() : null,
          },
        },
      },
    });
  }
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(work + sep));
  rmSync(directory, { recursive: true, force: true });
});

test("resumo, membros e detalhes mostram o último acesso sem expor credenciais", async () => {
  const summary = await request("/admin/admin-access/summary");
  assert.deepEqual(summary.data, {
    active: 2,
    suspended: 1,
    pending: 14,
    openInvites: 1,
  });
  const overview = await request("/admin/admin-access");
  assert.equal(overview.data.admins.length, 3);
  assert.equal(
    overview.data.admins.find((row) => row.id === memberId).lastLoginAt,
    "2026-11-02T12:00:00.000Z",
  );
  assert.ok(!overview.data.admins.some((row) => row.id === removedId));
  const detail = await request(`/admin/admin-access/accounts/${memberId}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.data.permissions.includes("Gerenciar e atribuir cargos"));
  assert.ok(detail.data.events.every((event) => event.authorId === memberId));
  assert.ok(
    !JSON.stringify([overview.data, detail.data]).includes("passwordHash"),
  );
  assert.ok(
    !JSON.stringify([overview.data, detail.data]).includes("tokenHash"),
  );
  assert.equal(
    (await request(`/admin/admin-access/accounts/${removedId}`)).status,
    404,
  );
});

test("solicitações e convites têm filtros e paginação completa, sem limites silenciosos", async () => {
  const first = await request("/admin/admin-access/requests"),
    second = await request("/admin/admin-access/requests?page=2");
  assert.equal(first.data.total, 14);
  assert.equal(first.data.items.length, 12);
  assert.equal(second.data.items.length, 2);
  assert.ok(
    !first.data.items.some((row) =>
      second.data.items.some((other) => other.id === row.id),
    ),
  );
  assert.equal(
    (await request("/admin/admin-access/requests?q=pending13%40nimbo.test"))
      .data.items.length,
    1,
  );
  assert.equal(
    (await request("/admin/admin-access/requests?status=history")).data.total,
    4,
  );
  for (const state of ["active", "expired", "used", "revoked"]) {
    const result = await request(`/admin/admin-access/invites?status=${state}`);
    assert.equal(result.data.total, 1);
    assert.equal(result.data.items[0].inviteStatus, state);
    assert.equal(result.data.items[0].issuedAt, null);
    assert.ok(!JSON.stringify(result.data).includes("tokenHash"));
    assert.ok(!JSON.stringify(result.data).includes("token="));
  }
  assert.equal(
    (await request("/admin/admin-access/invites?q=active%40nimbo.test")).data
      .total,
    1,
  );
  for (const path of [
    "requests?page=-1",
    "requests?status=active",
    "invites?status=invalid",
    "invites?q=" + "a".repeat(101),
  ])
    assert.equal((await request(`/admin/admin-access/${path}`)).status, 400);
});

test("clientes e visitantes não consultam nem alteram a equipe; mutações verificam origem e confirmação", async () => {
  for (const path of [
    "summary",
    "requests",
    "invites",
    `accounts/${memberId}`,
  ]) {
    assert.equal(
      (await request(`/admin/admin-access/${path}`, "GET", undefined, ""))
        .status,
      401,
    );
    assert.equal(
      (
        await request(
          `/client/admin-access/${path}`,
          "GET",
          undefined,
          clientCookie,
        )
      ).status,
      403,
    );
  }
  assert.equal(
    (
      await request(
        `/client/admin-access/accounts/${memberId}`,
        "PATCH",
        { active: false, confirm: true },
        clientCookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${memberId}`, "PATCH", {
        active: false,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        `/admin/admin-access/accounts/${memberId}`,
        "PATCH",
        { active: false, confirm: true },
        cookie,
        "https://attacker.invalid",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${adminId}`, "PATCH", {
        active: false,
        confirm: true,
      })
    ).status,
    409,
  );
});

test("suspender revoga sessões e recuperação, reativar preserva senha e exige novo login", async () => {
  const credential = await database.passwordCredential.findUniqueOrThrow({
    where: { userId: memberId },
  });
  await accounts.resetLink("marina@nimbo.test");
  const staleActor = await database.user.findUniqueOrThrow({
    where: { id: memberId },
  });
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${memberId}`, "PATCH", {
        active: false,
        confirm: true,
      })
    ).status,
    200,
  );
  assert.equal(
    await database.webSession.count({ where: { userId: memberId } }),
    0,
  );
  assert.equal(
    await database.passwordReset.count({ where: { userId: memberId } }),
    0,
  );
  assert.equal(
    (
      await database.passwordCredential.findUniqueOrThrow({
        where: { userId: memberId },
      })
    ).passwordHash,
    credential.passwordHash,
  );
  assert.equal(
    (
      await request(
        "/admin/admin-access/summary",
        "GET",
        undefined,
        memberCookie,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await request(
        "/admin/auth/login",
        "POST",
        { email: "marina@nimbo.test", password },
        "",
      )
    ).status,
    401,
  );
  const pending = await database.adminAccessRequest.findFirstOrThrow({
    where: { status: "PENDING" },
  });
  await assert.rejects(accounts.invite(staleActor, pending.id), {
    status: 403,
  });
  assert.equal(
    (
      await request(`/admin/admin-access/accounts/${memberId}`, "PATCH", {
        active: true,
        confirm: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(
        "/admin/admin-access/summary",
        "GET",
        undefined,
        memberCookie,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await request(
        "/admin/auth/login",
        "POST",
        { email: "marina@nimbo.test", password },
        "",
      )
    ).status,
    200,
  );
  assert.equal(
    await database.auditEvent.count({
      where: {
        action: { in: ["ADMIN_SUSPENDED", "ADMIN_REACTIVATED"] },
        userId: adminId,
      },
    }),
    2,
  );
});

test("convites revogados, renovados e usados mantêm situação sem aceitar links antigos", async () => {
  const row = await database.adminAccessRequest.create({
    data: { name: "Nova pessoa", email: "new-member@nimbo.test" },
  });
  const first = await request(`/admin/admin-access/${row.id}/approve`, "POST");
  assert.equal(first.status, 200);
  assert.equal(first.data.email, row.email);
  const oldToken = tokenFrom(first.data.url);
  assert.equal(
    (await request(`/admin/admin-access/${row.id}/revoke`, "POST")).status,
    400,
  );
  assert.equal(
    (
      await request(
        `/client/admin-access/${row.id}/revoke`,
        "POST",
        { confirm: true },
        clientCookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(`/admin/admin-access/${row.id}/revoke`, "POST", {
        confirm: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token: oldToken }, ""))
      .status,
    400,
  );
  assert.equal(
    (await request("/admin/admin-access/invites?status=revoked&q=new-member"))
      .data.total,
    1,
  );
  const renewed = await request(
      `/admin/admin-access/${row.id}/approve`,
      "POST",
    ),
    token = tokenFrom(renewed.data.url);
  assert.notEqual(token, oldToken);
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token: oldToken }, ""))
      .status,
    400,
  );
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token }, "")).status,
    200,
  );
  const stored = await database.adminInvite.findUniqueOrThrow({
    where: { requestId: row.id },
  });
  assert.equal(stored.tokenHash, tokenHash(token));
  assert.ok(stored.issuedAt);
  assert.equal(stored.revokedAt, null);
  const registrations = await Promise.all(
    [1, 2].map(() =>
      request(
        "/admin/auth/register",
        "POST",
        { token, name: row.name, password },
        "",
      ),
    ),
  );
  assert.equal(registrations.filter((value) => value.status === 201).length, 1);
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token }, "")).status,
    400,
  );
  const used = await request(
    "/admin/admin-access/invites?status=used&q=new-member",
  );
  assert.equal(used.data.items[0].inviteStatus, "used");
  assert.ok(used.data.items[0].usedAt);
  assert.equal(
    (
      await request(`/admin/admin-access/${row.id}/revoke`, "POST", {
        confirm: true,
      })
    ).status,
    409,
  );
  assert.equal(
    (await request(`/admin/admin-access/${row.id}/approve`, "POST")).status,
    404,
  );
});

test("convite direto exige administração, origem, confirmação e identidade válidas", async () => {
  const body = {
    name: "Pessoa convidada",
    email: "validation@nimbo.test",
    confirm: true,
  };
  const before = await database.adminAccessRequest.count();
  assert.equal(
    (await request("/admin/admin-access/invites", "POST", body, "")).status,
    401,
  );
  assert.equal(
    (await request("/client/admin-access/invites", "POST", body, clientCookie))
      .status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/admin-access/invites",
        "POST",
        body,
        cookie,
        "https://attacker.invalid",
      )
    ).status,
    403,
  );
  for (const invalid of [
    { ...body, confirm: false },
    { ...body, email: "invalid" },
    { ...body, name: " " },
    { ...body, name: "a".repeat(81) },
  ])
    assert.equal(
      (await request("/admin/admin-access/invites", "POST", invalid)).status,
      400,
    );
  const suspended = await database.user.create({
    data: { name: "Acesso suspenso", role: "ADMIN", active: false },
  });
  await assert.rejects(accounts.inviteDirect(suspended, body), { status: 403 });
  assert.equal(await database.adminAccessRequest.count(), before);
});

test("convite direto sem solicitação gera link privado de 48 horas e só permite cadastro no email convidado", async () => {
  const usersBefore = await database.user.count();
  const issued = await request("/admin/admin-access/invites", "POST", {
    name: "  Pessoa convidada  ",
    email: " Direct@Nimbo.test ",
    confirm: true,
  });
  assert.equal(issued.status, 201);
  assert.equal(issued.data.name, "Pessoa convidada");
  assert.equal(issued.data.email, "direct@nimbo.test");
  assert.equal(issued.data.emailSent, false);
  assert.equal(await database.user.count(), usersBefore);
  const row = await database.adminAccessRequest.findUniqueOrThrow({
    where: { email: "direct@nimbo.test" },
    include: { invite: true },
  });
  const token = tokenFrom(issued.data.url);
  assert.equal(row.status, "APPROVED");
  assert.equal(row.reviewedById, adminId);
  assert.equal(row.invite?.tokenHash, tokenHash(token));
  const remaining = row.invite!.expiresAt.getTime() - Date.now();
  assert.ok(remaining > 47.9 * 3600000 && remaining <= 48 * 3600000);
  const listed = await request(
    "/admin/admin-access/invites?q=direct%40nimbo.test",
  );
  assert.equal(listed.data.total, 1);
  assert.equal(listed.data.items[0].inviteStatus, "active");
  assert.ok(!JSON.stringify(listed.data).includes(token));
  const registered = await request(
    "/admin/auth/register",
    "POST",
    { token, name: "Pessoa convidada", email: "spoof@nimbo.test", password },
    "",
  );
  assert.equal(registered.status, 201);
  const user = await database.user.findUniqueOrThrow({
    where: { email: "direct@nimbo.test" },
  });
  assert.equal(user.role, "ADMIN");
  assert.equal(
    await database.user.count({ where: { email: "spoof@nimbo.test" } }),
    0,
  );
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token }, "")).status,
    400,
  );
});

test("convite direto reutiliza pedido pendente e recusa contas e convites existentes sem revogar links", async () => {
  const pending = await database.adminAccessRequest.create({
    data: { name: "Pedido anterior", email: "pending-direct@nimbo.test" },
  });
  const body = { name: "Nome revisado", email: pending.email, confirm: true };
  const first = await request("/admin/admin-access/invites", "POST", body);
  assert.equal(first.status, 201);
  assert.equal(first.data.requestId, pending.id);
  assert.equal(first.data.name, body.name);
  const token = tokenFrom(first.data.url);
  assert.equal(
    (await request("/admin/admin-access/invites", "POST", body)).status,
    409,
  );
  assert.equal(
    (await request("/admin/auth/invite", "POST", { token }, "")).status,
    200,
  );
  assert.equal(
    await database.adminInvite.count({ where: { requestId: pending.id } }),
    1,
  );
  assert.equal(
    (
      await database.adminInvite.findUniqueOrThrow({
        where: { requestId: pending.id },
      })
    ).tokenHash,
    tokenHash(token),
  );
  await database.user.create({
    data: { name: "Cliente existente", email: "existing-client@nimbo.test" },
  });
  await database.user.create({
    data: {
      name: "Administrador removido",
      email: "removed-admin@nimbo.test",
      role: "ADMIN",
      active: false,
      removedAt: new Date(),
    },
  });
  for (const email of [
    "root@nimbo.test",
    "existing-client@nimbo.test",
    "removed-admin@nimbo.test",
  ])
    assert.equal(
      (await request("/admin/admin-access/invites", "POST", { ...body, email }))
        .status,
      409,
    );
  assert.equal(
    await database.adminAccessRequest.count({
      where: {
        email: {
          in: [
            "root@nimbo.test",
            "existing-client@nimbo.test",
            "removed-admin@nimbo.test",
          ],
        },
      },
    }),
    0,
  );
});

test("convites diretos simultâneos para o mesmo email emitem um único link válido", async () => {
  const body = {
    name: "Convite simultâneo",
    email: "parallel-direct@nimbo.test",
    confirm: true,
  };
  const responses = await Promise.all([
    request("/admin/admin-access/invites", "POST", body),
    request("/admin/admin-access/invites", "POST", body),
  ]);
  assert.deepEqual(responses.map((result) => result.status).sort(), [201, 409]);
  const row = await database.adminAccessRequest.findUniqueOrThrow({
    where: { email: body.email },
  });
  assert.equal(
    await database.adminInvite.count({ where: { requestId: row.id } }),
    1,
  );
  const issued = responses.find((result) => result.status === 201)!;
  assert.equal(
    (
      await request(
        "/admin/auth/invite",
        "POST",
        { token: tokenFrom(issued.data.url) },
        "",
      )
    ).status,
    200,
  );
});

test("suspensões simultâneas preservam um administrador ativo e impedem ação com autorização antiga", async () => {
  await database.user.updateMany({
    where: { role: "ADMIN", id: { not: adminId } },
    data: { active: false },
  });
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
    request(`/admin/admin-access/accounts/${other.id}`, "PATCH", {
      active: false,
      confirm: true,
    }),
    request(
      `/admin/admin-access/accounts/${adminId}`,
      "PATCH",
      { active: false, confirm: true },
      `nimbo_admin_session=${session.token}`,
    ),
  ]);
  assert.equal(responses.filter((result) => result.status === 200).length, 1);
  assert.equal(
    await database.user.count({
      where: { role: "ADMIN", active: true, removedAt: null },
    }),
    1,
  );
});
