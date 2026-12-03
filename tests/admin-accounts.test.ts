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
import { tokenHash, verifyPassword } from "../src/portal/auth.js";
import type { PortalMailer } from "../src/portal/mail.js";
import type { PortalBot } from "../src/bot.js";

const workRoot = resolve("work");
mkdirSync(workRoot, { recursive: true });
const directory = mkdtempSync(join(workRoot, "accounts-test-")),
  url = databaseUrl(`file:${join(directory, "test.db")}`);
const database = createDatabase(url),
  server = createServer(),
  repository = new SettingsRepository(database);
const password = "Admin fixture 2026",
  replacement = "Recovered fixture 2026";
let origin = "",
  cookie = "",
  adminId = "",
  requestId = "",
  inviteToken = "";
const sent: { to: string; text: string }[] = [];
const mailer: PortalMailer = {
  ready: false,
  async send(to, _subject, text) {
    sent.push({ to, text });
  },
};
const bot: PortalBot = {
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
let accounts: AdminAccounts;
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  session = "",
) {
  const response = await fetch(`${origin}/api/admin${path}`, {
    method,
    headers: {
      Origin: origin,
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
const extractToken = (link: string) =>
  new URLSearchParams(new URL(link).hash.split("?")[1]).get("token")!;
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await database.user.create({
    data: { name: "Cliente anterior", email: null },
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  server.on(
    "request",
    createPortalApp({
      database,
      repository,
      bot,
      origin,
      development: false,
      mailer,
    }),
  );
  accounts = new AdminAccounts(database, origin, mailer);
});
after(async () => {
  await accounts.drainMail();
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(`${workRoot}${sep}`));
  rmSync(directory, { recursive: true, force: true });
});

test("clientes cadastrados antes da configuração não impedem a criação do primeiro administrador", async () => {
  assert.equal((await request("/session")).data.setupRequired, true);
  const setup = await request("/auth/setup", "POST", {
    name: "Admin",
    email: "admin@nimbo.test",
    password,
  });
  assert.equal(setup.status, 201);
  adminId = setup.data.user.id;
  cookie = setup.cookie;
  assert.equal((await request("/session")).data.setupRequired, false);
});
test("solicitar cadastro não cria administrador e convites exigem uma sessão administrativa", async () => {
  const body = {
    name: "Nova administração",
    email: "new@nimbo.test",
    role: "ADMIN",
    password,
  };
  assert.equal(
    (await request("/auth/access-request", "POST", body)).status,
    202,
  );
  assert.equal(
    (await request("/auth/access-request", "POST", body)).status,
    202,
  );
  assert.equal(await database.user.count({ where: { role: "ADMIN" } }), 1);
  assert.equal(await database.adminAccessRequest.count(), 1);
  requestId = (
    await database.adminAccessRequest.findUniqueOrThrow({
      where: { email: body.email },
    })
  ).id;
  assert.equal(
    (await request(`/admin-access/${requestId}/approve`, "POST")).status,
    401,
  );
  assert.equal((await request("/admin-access")).status, 401);
  assert.equal(
    (await request("/auth/register", "POST", { ...body, token: "invalid" }))
      .status,
    400,
  );
});
test("aprovação gera convite copiável sem SMTP, e o banco guarda apenas o hash", async () => {
  const invite = await request(
    `/admin-access/${requestId}/approve`,
    "POST",
    {},
    cookie,
  );
  assert.equal(invite.status, 200);
  assert.equal(invite.data.emailSent, false);
  inviteToken = extractToken(invite.data.url);
  const stored = await database.adminInvite.findUniqueOrThrow({
    where: { requestId },
  });
  assert.equal(stored.tokenHash, tokenHash(inviteToken));
  assert.notEqual(stored.tokenHash, inviteToken);
  assert.equal(
    (await request("/auth/invite", "POST", { token: inviteToken })).data.email,
    "new@nimbo.test",
  );
  await database.adminInvite.update({
    where: { requestId },
    data: { expiresAt: new Date(0) },
  });
  assert.equal(
    (
      await request("/auth/register", "POST", {
        token: inviteToken,
        name: "Novo",
        password,
      })
    ).status,
    400,
  );
});
test("novo convite invalida o anterior e só pode cadastrar uma conta com o email aprovado", async () => {
  mailer.ready = true;
  const regenerated = await request(
    `/admin-access/${requestId}/approve`,
    "POST",
    {},
    cookie,
  );
  const validToken = extractToken(regenerated.data.url);
  assert.equal(regenerated.data.emailSent, true);
  assert.equal(sent[0]!.to, "new@nimbo.test");
  assert.equal(
    (await request("/auth/invite", "POST", { token: inviteToken })).status,
    400,
  );
  const attempts = await Promise.all([
    request("/auth/register", "POST", {
      token: validToken,
      name: "Novo",
      email: "attacker@nimbo.test",
      password,
    }),
    request("/auth/register", "POST", {
      token: validToken,
      name: "Novo",
      password,
    }),
  ]);
  assert.equal(attempts.filter((row) => row.status === 201).length, 1);
  assert.ok(attempts.every((row) => [201, 400, 409].includes(row.status)));
  assert.equal(
    await database.user.count({
      where: { email: "new@nimbo.test", role: "ADMIN" },
    }),
    1,
  );
  assert.equal(
    await database.user.count({ where: { email: "attacker@nimbo.test" } }),
    0,
  );
  assert.equal(
    (
      await request("/auth/login", "POST", {
        email: "new@nimbo.test",
        password,
      })
    ).status,
    200,
  );
});
test("recusar uma solicitação revoga seu convite sem criar uma conta", async () => {
  await request("/auth/access-request", "POST", {
    name: "Recusado",
    email: "denied@nimbo.test",
  });
  const row = await database.adminAccessRequest.findUniqueOrThrow({
    where: { email: "denied@nimbo.test" },
  });
  const invite = await request(
    `/admin-access/${row.id}/approve`,
    "POST",
    {},
    cookie,
  );
  assert.equal(
    (await request(`/admin-access/${row.id}/reject`, "POST", {}, cookie))
      .status,
    200,
  );
  assert.equal(
    (
      await request("/auth/invite", "POST", {
        token: extractToken(invite.data.url),
      })
    ).status,
    400,
  );
});
test("recuperação não enumera contas, não retorna tokens e limita emails repetidos", async () => {
  const unknown = await request("/auth/forgot", "POST", {
    email: "unknown@nimbo.test",
  });
  const found = await request("/auth/forgot", "POST", {
    email: "admin@nimbo.test",
  });
  assert.equal(found.status, 202);
  assert.deepEqual(found.data, unknown.data);
  await accounts.drainMail();
  const email = sent.find((row) => row.to === "admin@nimbo.test")!;
  assert.ok(email.text.includes("#recuperar?token="));
  const token = /token=([a-f0-9]{64})/u.exec(email.text)![1]!;
  assert.ok(!JSON.stringify(found.data).includes(token));
  assert.ok(
    await database.passwordReset.findUnique({
      where: { tokenHash: tokenHash(token) },
    }),
  );
  await request("/auth/forgot", "POST", { email: "admin@nimbo.test" });
  await accounts.drainMail();
  assert.equal(sent.filter((row) => row.to === "admin@nimbo.test").length, 1);
});
test("links expirados não alteram a senha e a recuperação pelo terminal funciona sem email", async () => {
  const old = await accounts.resetLink("admin@nimbo.test");
  await database.passwordReset.update({
    where: { userId: adminId },
    data: { expiresAt: new Date(0) },
  });
  assert.equal(
    (
      await request("/auth/reset", "POST", {
        token: extractToken(old!.url),
        password: replacement,
      })
    ).status,
    400,
  );
  const output = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/recover-account.ts",
      "--email",
      "admin@nimbo.test",
    ],
    {
      env: {
        ...process.env,
        DATABASE_URL: url,
        PUBLIC_ORIGIN: origin,
        SMTP_HOST: "",
      },
      encoding: "utf8",
    },
  );
  assert.ok(output.includes("#recuperar?token="));
  const token = /token=([a-f0-9]{64})/u.exec(output)![1]!;
  assert.equal(
    (await request("/auth/reset", "POST", { token, password: "short" })).status,
    400,
  );
  assert.equal(
    (await request("/auth/reset", "POST", { token, password: replacement }))
      .status,
    200,
  );
  assert.equal(
    (await request("/overview", "GET", undefined, cookie)).status,
    401,
  );
  assert.equal(
    (await request("/auth/reset", "POST", { token, password })).status,
    400,
  );
  assert.equal(
    (
      await request("/auth/login", "POST", {
        email: "admin@nimbo.test",
        password,
      })
    ).status,
    401,
  );
  const login = await request("/auth/login", "POST", {
    email: "admin@nimbo.test",
    password: replacement,
  });
  assert.equal(login.status, 200);
  cookie = login.cookie;
  const credential = await database.passwordCredential.findUniqueOrThrow({
    where: { userId: adminId },
  });
  assert.equal(
    await verifyPassword(replacement, credential.passwordHash),
    true,
  );
});
test("trocar os dados da conta revoga recuperações pendentes e falta de SMTP é informada", async () => {
  const link = await accounts.resetLink("admin@nimbo.test");
  assert.equal(
    (
      await request(
        "/account",
        "PATCH",
        { name: "Administrador", email: "admin@nimbo.test" },
        cookie,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/auth/reset", "POST", {
        token: extractToken(link!.url),
        password,
      })
    ).status,
    400,
  );
  mailer.ready = false;
  assert.equal(
    (await request("/auth/forgot", "POST", { email: "admin@nimbo.test" }))
      .status,
    503,
  );
});
