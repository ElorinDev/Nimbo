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
import {
  DiscordAccess,
  DiscordApi,
  TokenVault,
  canManageGuild,
} from "../src/portal/discord.js";
import type {
  DiscordGateway,
  DiscordProfile,
  DiscordGuild,
} from "../src/portal/discord.js";
import type { PortalBot } from "../src/bot.js";
import { hashPassword, tokenHash } from "../src/portal/auth.js";
import { BillingService } from "../src/billing/service.js";
import type {
  PaymentGateway,
  RemoteSubscription,
} from "../src/billing/gateway.js";

const workRoot = resolve("work");
mkdirSync(workRoot, { recursive: true });
const directory = mkdtempSync(join(workRoot, "discord-test-")),
  url = databaseUrl(`file:${join(directory, "test.db")}`);
const database = createDatabase(url),
  repository = new SettingsRepository(database),
  server = createServer();
const guildId = "111111111111111111",
  candidateId = "222222222222222222",
  memberGuildId = "333333333333333333";
const password = "Discord fixture 2026";
let origin = "",
  cookie = "",
  userId = "",
  refreshes = 0,
  linkedCookie = "";
let profile: DiscordProfile = {
  id: "444444444444444444",
  username: "Cliente Discord",
  email: "discord@nimbo.test",
  verified: true,
};
let guilds: DiscordGuild[] = [
  {
    id: guildId,
    name: "Servidor instalado",
    icon: null,
    owner: false,
    permissions: "32",
  },
  {
    id: candidateId,
    name: "Comunidade nova",
    icon: null,
    owner: true,
    permissions: "0",
  },
  {
    id: memberGuildId,
    name: "Sou apenas membro",
    icon: null,
    owner: false,
    permissions: "0",
  },
];
const gateway: DiscordGateway = {
  ready: true,
  authorize(state, challenge, guild) {
    return `https://discord.com/oauth2/authorize?${new URLSearchParams({ state, code_challenge: challenge, ...(guild ? { guild_id: guild } : {}) })}`;
  },
  async exchange(code, verifier) {
    assert.equal(code, "fixture-code");
    assert.match(verifier, /^[a-zA-Z0-9_-]{43}$/u);
    return {
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
      expires_in: 3600,
      scope: "identify email guilds",
    };
  },
  async refresh() {
    refreshes++;
    await new Promise((done) => setTimeout(done, 10));
    return {
      access_token: "fixture-refreshed-access",
      refresh_token: "fixture-refreshed-refresh",
      expires_in: 3600,
      scope: "identify email guilds",
    };
  },
  async profile() {
    return profile;
  },
  async guilds() {
    return guilds;
  },
};
const bot: PortalBot = {
  status: () => ({
    online: true,
    configured: true,
    name: "QA",
    latency: 0,
    uptimeSeconds: 0,
    prefixCommandsEnabled: true,
    inviteUrl: null,
  }),
  guilds: () => [
    { id: guildId, name: "Servidor instalado", iconUrl: null, members: 10 },
    {
      id: memberGuildId,
      name: "Sou apenas membro",
      iconUrl: null,
      members: 20,
    },
  ],
};
const vault = new TokenVault("ab".repeat(32)),
  discord = new DiscordAccess(database, bot, gateway, vault);
let mpSubscription: RemoteSubscription;
const payments: PaymentGateway = {
  ready: true,
  missing: [],
  async create() {
    throw new Error("Unused");
  },
  async subscription() {
    return mpSubscription;
  },
  async find() {
    return mpSubscription;
  },
  async invoices() {
    return [];
  },
  async invoice() {
    throw new Error("Unused");
  },
  async payment() {
    throw new Error("Unused");
  },
  async cancel() {
    mpSubscription = {
      ...mpSubscription,
      status: "cancelled",
      last_modified: new Date().toISOString(),
    };
  },
};
const billing = new BillingService(database, payments);
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  session = cookie,
) {
  const result = await fetch(`${origin}/api/client${path}`, {
    method,
    redirect: "manual",
    headers: {
      Origin: origin,
      Cookie: session,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: result.status,
    data: result.headers.get("content-type")?.includes("json")
      ? await result.json()
      : null,
    location: result.headers.get("location"),
    cookies: result.headers.getSetCookie(),
  };
}
async function start(query = "", session = "") {
  const result = await request(
    `/auth/discord/start${query}`,
    "GET",
    undefined,
    session,
  );
  assert.equal(result.status, 302);
  const state = new URL(result.location!).searchParams.get("state")!;
  const browser = result.cookies
    .find((value) => value.startsWith("nimbo_oauth_browser="))!
    .split(";")[0]!;
  return { state, browser };
}
const finish = (
  attempt: { state: string; browser: string },
  browser = attempt.browser,
) =>
  request(
    `/auth/discord/callback?${new URLSearchParams({ state: attempt.state, code: "fixture-code" })}`,
    "GET",
    undefined,
    browser,
  );
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await database.user.create({
    data: {
      name: "Admin",
      email: "admin@nimbo.test",
      role: "ADMIN",
      adminRoleId: "administrador",
      credential: { create: { passwordHash: await hashPassword(password) } },
    },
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
      billing,
      discord,
      origin,
      development: false,
    }),
  );
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(`${workRoot}${sep}`));
  rmSync(directory, { recursive: true, force: true });
});

test("OAuth valida o navegador, cria cliente automaticamente e nunca persiste tokens em texto puro", async () => {
  const attempt = await start();
  const stored = await database.oAuthAttempt.findUniqueOrThrow({
    where: { stateHash: tokenHash(attempt.state) },
  });
  assert.notEqual(stored.verifier, vault.open(stored.verifier));
  const invalid = await finish(attempt, "");
  assert.match(invalid.location!, /discord-error/u);
  assert.equal(await database.discordAccount.count(), 0);
  const result = await finish(attempt);
  assert.equal(result.location, `${origin}/clientes#overview`);
  cookie = result.cookies
    .find((value) => value.startsWith("nimbo_client_session="))!
    .split(";")[0]!;
  const account = await database.discordAccount.findUniqueOrThrow({
    where: { discordId: profile.id },
    include: { user: true },
  });
  userId = account.userId;
  assert.equal(account.user.role, "CLIENT");
  assert.notEqual(account.accessToken, "fixture-access");
  assert.equal(vault.open(account.accessToken), "fixture-access");
  assert.equal(
    await database.passwordCredential.count({ where: { userId } }),
    0,
  );
  assert.match((await finish(attempt)).location!, /discord-error/u);
  assert.equal(await database.discordAccount.count(), 1);
});
test("o painel sincroniza apenas servidores gerenciáveis e oferece instalação nas comunidades restantes", async () => {
  const overview = await request("/overview");
  assert.equal(overview.status, 200);
  assert.deepEqual(
    overview.data.guilds.map((guild: { id: string }) => guild.id),
    [guildId],
  );
  assert.deepEqual(
    overview.data.availableGuilds.map((guild: { id: string }) => guild.id),
    [candidateId],
  );
  assert.equal(overview.data.guilds[0].entitlement.premium, false);
  assert.equal(overview.data.discordLinked, true);
  assert.equal(overview.data.hasPassword, false);
  assert.equal(
    (
      await request(
        `/auth/discord/start?intent=install&guildId=${memberGuildId}`,
      )
    ).status,
    403,
  );
  const installing = await start(
    `?intent=install&guildId=${candidateId}`,
    cookie,
  );
  assert.equal(
    (await finish(installing)).location,
    `${origin}/clientes#servers`,
  );
});
test("perder Gerenciar servidor bloqueia alterações imediatamente, mesmo com vínculo antigo", async () => {
  const original = guilds;
  guilds = [];
  assert.equal(
    (
      await request(`/guilds/${guildId}/settings`, "PATCH", {
        mode: "BOTH",
        prefix: "?",
      })
    ).status,
    403,
  );
  assert.equal((await request("/overview")).data.guilds.length, 0);
  assert.equal(await database.guildAssignment.count({ where: { userId } }), 0);
  guilds = original;
  await request("/overview");
});
test("o responsável mantém acesso à cobrança e ao cancelamento ao sair do servidor", async () => {
  const subscription = await database.subscription.create({
    data: {
      userId,
      guildId,
      priceId: "nimbo-premium-test-price",
      providerId: "mp-fixture",
      status: "AUTHORIZED",
    },
  });
  await database.subscriptionLease.create({
    data: { guildId, subscriptionId: subscription.id },
  });
  mpSubscription = {
    id: "mp-fixture",
    external_reference: subscription.id,
    status: "authorized",
    last_modified: new Date(Date.now() - 1000).toISOString(),
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: 0.01,
      currency_id: "BRL",
    },
  };
  const original = guilds;
  guilds = [];
  const overview = await request("/billing");
  assert.equal(overview.status, 200);
  assert.equal(overview.data.subscriptions[0].id, subscription.id);
  assert.equal(
    (await request(`/billing/subscriptions/${subscription.id}/cancel`, "POST"))
      .status,
    200,
  );
  assert.equal(mpSubscription.status, "cancelled");
  guilds = original;
});
test("refreshes simultâneos renovam um único token, e permissões de administrador são reconhecidas", async () => {
  await database.discordAccount.update({
    where: { userId },
    data: { expiresAt: new Date(0) },
  });
  await Promise.all([
    discord.managed(
      await database.user.findUniqueOrThrow({ where: { id: userId } }),
    ),
    discord.managed(
      await database.user.findUniqueOrThrow({ where: { id: userId } }),
    ),
  ]);
  assert.equal(refreshes, 1);
  assert.equal(
    canManageGuild({ ...guilds[0]!, owner: false, permissions: "8" }),
    true,
  );
  assert.equal(
    canManageGuild({ ...guilds[0]!, owner: false, permissions: "0" }),
    false,
  );
  assert.throws(() => vault.open("bad.ciphertext.value"));
});
test("contas legadas são vinculadas por sessão autenticada, sem associação automática por email", async () => {
  const legacy = await database.user.create({
    data: {
      name: "Legado",
      email: "legacy@nimbo.test",
      credential: { create: { passwordHash: await hashPassword(password) } },
    },
  });
  profile = {
    id: "555555555555555555",
    username: "Legado",
    email: "legacy@nimbo.test",
    verified: true,
  };
  assert.match((await finish(await start())).location!, /discord-error/u);
  assert.equal(
    await database.discordAccount.count({ where: { userId: legacy.id } }),
    0,
  );
  const login = await request(
    "/auth/login",
    "POST",
    { email: legacy.email, password },
    "",
  );
  linkedCookie = login.cookies[0]!.split(";")[0]!;
  assert.equal(
    (await finish(await start("?intent=link", linkedCookie))).location,
    `${origin}/clientes#overview`,
  );
  assert.equal(
    (
      await database.discordAccount.findUniqueOrThrow({
        where: { discordId: profile.id },
      })
    ).userId,
    legacy.id,
  );
});
test("email de administrador não promove o cliente e pode ser usado como contato de cobrança", async () => {
  profile = {
    id: "666666666666666666",
    username: "Mesmo email",
    email: "admin@nimbo.test",
    verified: true,
  };
  const result = await finish(await start());
  assert.equal(result.location, `${origin}/clientes#overview`);
  const session = result.cookies
    .find((value) => value.startsWith("nimbo_client_session="))!
    .split(";")[0]!;
  const user = (await request("/session", "GET", undefined, session)).data.user;
  assert.equal(user.role, "CLIENT");
  assert.equal(user.email, null);
  assert.equal(
    (
      await request(
        "/account",
        "PATCH",
        { name: "Cliente", billingEmail: "admin@nimbo.test" },
        session,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await database.userBillingContact.findUniqueOrThrow({
        where: { userId: user.id },
      })
    ).email,
    "admin@nimbo.test",
  );
});
test("tentativas expiradas e vínculos cuja sessão foi revogada são rejeitados", async () => {
  const expired = await start();
  await database.oAuthAttempt.update({
    where: { stateHash: tokenHash(expired.state) },
    data: { expiresAt: new Date(0) },
  });
  assert.match((await finish(expired)).location!, /discord-error/u);
  const linking = await start("?intent=link", linkedCookie);
  await request("/auth/logout", "POST", {}, linkedCookie);
  assert.match((await finish(linking)).location!, /discord-error/u);
});
test("a administração edita clientes Discord sem email ou senha local e não substitui seus vínculos", async () => {
  const login = await fetch(origin + "/api/admin/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@nimbo.test", password }),
  });
  const adminCookie = login.headers.getSetCookie()[0]!.split(";")[0]!;
  const linked = await database.discordAccount.findUniqueOrThrow({
    where: { discordId: "666666666666666666" },
  });
  const edit = async (extra = {}) =>
    fetch(origin + "/api/admin/clients/" + linked.userId, {
      method: "PATCH",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        name: "Cliente atualizado",
        email: "",
        active: true,
        guildIds: [guildId],
        ...extra,
      }),
    });
  assert.equal((await edit()).status, 200);
  assert.equal(
    (await database.user.findUniqueOrThrow({ where: { id: linked.userId } }))
      .email,
    null,
  );
  assert.equal(
    await database.guildAssignment.count({ where: { userId: linked.userId } }),
    0,
  );
  assert.equal((await edit({ password })).status, 400);
  assert.equal(
    await database.passwordCredential.count({
      where: { userId: linked.userId },
    }),
    0,
  );
});

test("aliases locais abrem o portal na origem configurada e preservam caminho e query", async () => {
  const alias = new URL(origin);
  alias.hostname = "localhost";
  for (const path of [
    "/",
    "/clientes",
    "/administracao",
    "/clientes/?view=login",
  ]) {
    const response = await fetch(alias.origin + path, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), origin + path);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.getSetCookie().length, 0);
  }
});

test("o início do OAuth troca de origem antes de emitir cookies e preserva apenas a intenção permitida", async () => {
  const alias = new URL(origin);
  alias.hostname = "localhost";
  const count = await database.oAuthAttempt.count();
  for (const [query, expected] of [
    ["", ""],
    ["?intent=link&returnTo=https://example.invalid", "?intent=link"],
    [
      "?intent=install&guildId=" + candidateId,
      "?intent=install&guildId=" + candidateId,
    ],
  ]) {
    const response = await fetch(
      alias.origin + "/api/client/auth/discord/start" + query,
      { redirect: "manual" },
    );
    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get("location"),
      origin + "/api/client/auth/discord/start" + expected,
    );
    assert.equal(response.headers.getSetCookie().length, 0);
  }
  assert.equal(await database.oAuthAttempt.count(), count);
  const canonical = await request("/auth/discord/start", "GET", undefined, "");
  assert.equal(canonical.status, 302);
  assert.equal(new URL(canonical.location!).origin, "https://discord.com");
  assert.ok(
    canonical.cookies.some((value) => value.startsWith("nimbo_oauth_browser=")),
  );
  assert.equal(await database.oAuthAttempt.count(), count + 1);
});

test("o adaptador Discord usa PKCE, troca de código no servidor e pagina a lista de servidores", async () => {
  const api = new DiscordApi(
    "https://nimbo.example",
    "777777777777777777",
    "fixture-secret",
  );
  const auth = new URL(api.authorize("state", "challenge", candidateId));
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  assert.equal(auth.searchParams.get("disable_guild_select"), "true");
  assert.equal(
    auth.searchParams.get("scope"),
    "identify email guilds bot applications.commands",
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const target = String(input);
    if (target.endsWith("/oauth2/token")) {
      const params = new URLSearchParams(String(init?.body));
      assert.equal(params.get("code_verifier"), "fixture-verifier");
      assert.equal(params.get("client_secret"), "fixture-secret");
      return Response.json({
        access_token: "access",
        refresh_token: "refresh",
        expires_in: 3600,
        scope: "identify email guilds",
      });
    }
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer access",
    );
    return Response.json(
      target.endsWith("after=0")
        ? Array.from({ length: 200 }, (_, index) => ({
            ...guilds[0],
            id: String(100000000000000000n + BigInt(index)),
          }))
        : [guilds[0]],
    );
  }) as typeof fetch;
  try {
    await api.exchange("fixture-code", "fixture-verifier");
    assert.equal((await api.guilds("access")).length, 201);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
