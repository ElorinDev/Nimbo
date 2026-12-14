import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { Collection, PermissionFlagsBits as P, ChannelType } from "discord.js";
import DB from "better-sqlite3";
import express from "express";
import { createDatabase } from "../src/database.js";
import {
  config,
  createRule,
  normalize,
  cap,
  snapshot,
  live,
  day,
} from "../src/community/config.js";
import { modules } from "../src/community/modules.js";
import {
  level,
  purchase,
  total,
  rewardActivity,
  transfer,
  record,
  rank,
  metric,
  summary,
  draw,
  calculate,
} from "../src/community/ledger.js";
import {
  card,
  resources,
  safeRole,
  validateResources,
} from "../src/community/discord.js";
import { tickets } from "../src/community/tickets.js";
import { communityInteraction } from "../src/community/actions.js";
import { parseFeed } from "../src/community/feeds.js";
import { violates, CommunityRuntime } from "../src/community/runtime.js";
import { communityRoutes, integrationRoutes } from "../src/community/routes.js";
import { SettingsRepository } from "../src/settings.js";
import { readLimits } from "../src/billing/catalog.js";
import {
  fingerprint,
  assertPreserved,
} from "../scripts/discloud/persistence.mjs";
import { HttpError } from "../src/portal/auth.js";
import { databaseUrl } from "../src/config.js";

mkdirSync("work", { recursive: true });
const root = mkdtempSync(resolve("work/community-test-"));
const file = join(root, "test.db");
const guildId = "111111111111111111",
  second = "222222222222222222",
  member = "333333333333333333",
  other = "444444444444444444",
  channelId = "555555555555555555";
const db = createDatabase(databaseUrl("file:" + file));
const server = createServer();
let url = "";
const sent: any[] = [];
let admin = true;
const textChannel = {
  type: ChannelType.GuildText,
  id: channelId,
  name: "teste",
  guildId,
  viewable: true,
  permissionsFor: () => ({ has: () => true }),
  send: async (payload: any) => {
    sent.push(payload);
    return { id: "msg" + sent.length };
  },
};
const guild: any = {
  id: guildId,
  name: "Teste",
  members: {
    fetch: async () => ({
      id: member,
      permissions: { has: (p: bigint) => p === P.ManageGuild || admin },
    }),
  },
  channels: { cache: new Collection([[channelId, textChannel]]) },
  roles: { cache: new Collection() },
};
const client: any = { guilds: { cache: new Collection([[guildId, guild]]) } };
const rule = (
  featureCode: string,
  input: Record<string, unknown> = {},
  id = guildId,
) =>
  db.$transaction((tx) => createRule(tx, id, { featureCode, ...input }), {
    isolationLevel: "Serializable",
  });
before(async () => {
  const sql = new DB(file);
  const dirs = readdirSync("prisma/migrations")
    .filter((s) => /^\d/.test(s))
    .sort();
  const migration = dirs.findIndex((s) => s.endsWith("_community"));
  const run = (dir: string) =>
    sql.exec(
      readFileSync(join("prisma/migrations", dir, "migration.sql"), "utf8"),
    );
  dirs.slice(0, migration).forEach(run);
  sql.exec("UPDATE plan_prices SET amount_cents=1100 WHERE id='nimbo-plus-1'");
  const previous = fingerprint(file);
  dirs.slice(migration).forEach(run);
  assertPreserved(file, previous);
  assert.deepEqual(sql.pragma("foreign_key_check"), []);
  sql.close();
  await db.guild.createMany({ data: [{ id: guildId }, { id: second }] });
  const user = await db.user.create({
    data: {
      name: "Cliente teste",
      discordAccount: {
        create: {
          discordId: member,
          accessToken: "fixture",
          refreshToken: "fixture",
          expiresAt: new Date(),
        },
      },
    },
  });
  const app = express();
  app.use(express.json());
  const bot: any = {
    community: { guild: (id: string) => (id === guildId ? guild : null) },
    status: () => ({ prefixCommandsEnabled: true }),
  };
  integrationRoutes(app, db, bot);
  app.use((req, res, next) => {
    res.locals.user = user;
    next();
  });
  communityRoutes(app, db, bot, async (_, id) => {
    if (id !== guildId) throw new HttpError(403, "Sem acesso");
  });
  app.use((e: any, _req: any, res: any, _next: any) =>
    res.status(e.status ?? 500).json({ error: e.message }),
  );
  server.on("request", app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  url = "http://127.0.0.1:" + addr.port + "/api/";
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await db.$disconnect();
});
const request = (data?: unknown, id = guildId) =>
  fetch(
    url + "guilds/" + id + "/community",
    data
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
test("comandos personalizados não podem reutilizar nomes nativos", async () => {
  const res = await request({
    action: "create",
    featureCode: "COMMAND",
    trigger: "  Ban ",
    body: "Teste",
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /nativo/);
});
test("novas associações preservam preços personalizados e o instantâneo detecta alterações", async () => {
  assert.equal(
    (await db.planPrice.findUniqueOrThrow({ where: { id: "nimbo-plus-1" } }))
      .amountCents,
    1100,
  );
  const expected = fingerprint(file);
  assert.equal(Object.keys(expected).length, 42);
  const q = await rule("BACKUP");
  assert.throws(() => assertPreserved(file, expected));
  assert.ok(q.id);
  assert.equal(await db.feature.count(), Object.keys(modules).length + 3);
  for (const id of ["nimbo-free", "nimbo-plus", "nimbo-pro"]) {
    const rows = await db.planFeature.findMany({ where: { planId: id } });
    for (const r of rows) {
      const spec = modules[r.featureCode];
      if (!spec) continue;
      if (spec.unit) {
        const n = r.maxQuantity ?? 0;
        assert.ok(n <= spec.max && (n > 0 || spec.unlimited));
      } else assert.equal(r.maxQuantity, null);
    }
  }
});
test("controle de acesso, limites por servidor e alterações concorrentes", async () => {
  assert.equal((await request(undefined, second)).status, 403);
  admin = false;
  assert.equal((await request()).status, 403);
  admin = true;
  assert.equal(
    (
      await request({
        action: "create",
        featureCode: "WELCOME",
        body: "Oi",
        channelId: second,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request({
        action: "create",
        featureCode: "WELCOME",
        body: "Olá, {membro}!",
        channelId,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request({
        action: "create",
        featureCode: "WELCOME",
        body: "Olá",
        channelId,
      })
    ).status,
    409,
  );
  assert.equal((await config(db, second)).has("WELCOME"), false);
  await assert.rejects(rule("API"), /plano/);
  const attempts = await Promise.allSettled([
    rule("POLL", {
      channelId,
      label: "Teste",
      endsAt: new Date(Date.now() + day).toISOString(),
    }),
    rule("POLL", {
      channelId,
      label: "Outra",
      endsAt: new Date(Date.now() + day).toISOString(),
    }),
  ]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  assert.throws(() => readLimits({ WINNERS: 0 }, ["WINNERS"]));
  assert.throws(() => readLimits({ CLEAN: 101 }, ["CLEAN"]));
  assert.equal(readLimits({ STORE: 0 }, ["STORE"]).STORE, 0);
});
test("filtros, hierarquia de cargos e validade de regras", async () => {
  await rule("WORD", { trigger: "bloqueado" });
  await rule("INVITE");
  const c = await config(db, guildId);
  assert.ok(violates(c, channelId, "BLOQUEADO"));
  assert.ok(violates(c, channelId, "discord.gg/example"));
  assert.ok(!violates(c, channelId, "olá"));
  assert.throws(() =>
    normalize(
      {
        featureCode: "GIVEAWAY",
        channelId,
        label: "Teste",
        value: 2,
        endsAt: new Date(Date.now() + day).toISOString(),
      },
      c.plan,
    ),
  );
  assert.throws(() =>
    normalize(
      {
        featureCode: "POLL",
        channelId,
        label: "Teste",
        startsAt: new Date(Date.now() + 10000).toISOString(),
        endsAt: new Date(Date.now() + day).toISOString(),
      },
      c.plan,
    ),
  );
  assert.equal(
    safeRole({
      id: "role",
      guild,
      editable: true,
      permissions: { any: () => true },
    } as any),
    false,
  );
  const options = await resources(guild, member);
  assert.throws(() =>
    validateResources(
      { featureCode: "AUTO_ROLE", channelId: null, roleId: other },
      options,
    ),
  );
  assert.throws(() => calculate("process.exit()"));
  assert.throws(() => calculate("1/0"));
  assert.equal(calculate("3,5 * 2"), "7");
  assert.equal(card(c, "Teste", "Nome", "Progresso", 0.25).attachment[0], 137);
});
test("saldo transacional, compra, estorno de transação e isolamento", async () => {
  await rule("WALLET");
  const item = await rule("STORE", { label: "Insígnia", value: 20 });
  const c = await config(db, guildId);
  await record(db, guildId, member, "COIN", 100);
  await purchase(db, guildId, member, c, item.id, "purchase");
  await assert.rejects(purchase(db, guildId, member, c, item.id, "purchase"));
  assert.equal(await total(db, guildId, member, "COIN"), 80);
  const send = () =>
    db.$transaction((tx) => transfer(tx, guildId, member, other, 70, "tx"), {
      isolationLevel: "Serializable",
    });
  await send();
  await assert.rejects(send());
  assert.equal(await total(db, guildId, member, "COIN"), 10);
  assert.equal(await total(db, guildId, other, "COIN"), 70);
  assert.equal(await total(db, second, member, "COIN"), 0);
  await assert.rejects(
    db.$transaction((tx) => transfer(tx, guildId, member, member, 1, "self")),
  );
});
test("XP não duplica no mesmo minuto, ranking e indicadores respeitam escopo", async () => {
  await rule("XP");
  await rule("MESSAGES");
  const c = await config(db, guildId),
    now = new Date();
  assert.equal(
    await rewardActivity(db, guildId, member, c, [], false, now),
    10,
  );
  await assert.rejects(rewardActivity(db, guildId, member, c, [], false, now));
  assert.equal(level(400), 2);
  assert.equal(
    (await rank(db, guildId, "XP", new Date(0), new Date(Date.now() + 1000)))[0]
      ?.points,
    10,
  );
  await metric(db, guildId, "messages", 2);
  assert.equal((await summary(db, guildId, c)).totals.messages, 2);
  assert.deepEqual((await summary(db, second, c)).totals, {});
});
test("publicação única e registro de voto pelo Discord simulado", async () => {
  const runtime = new CommunityRuntime(
    new SettingsRepository(db),
    client,
    () => {},
    true,
  );
  await runtime.tick();
  await runtime.tick();
  assert.equal(sent.length, 1);
  const c = await config(db, guildId),
    poll = c.one("POLL")!;
  const interaction: any = {
    inCachedGuild: () => true,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    channelId,
    guildId,
    guild,
    message: { id: poll.runtime!.messageId },
    user: { id: member },
    customId: "community:yes:" + poll.id,
    deferReply: async () => {},
    editReply: async () => {},
    reply: async () => {},
  };
  await communityInteraction(interaction, db);
  await communityInteraction(
    { ...interaction, customId: "community:no:" + poll.id },
    db,
  );
  await communityInteraction(
    { ...interaction, guildId: second, user: { id: other } },
    db,
  );
  const votes = await db.communityVote.findMany();
  assert.equal(votes.length, 1);
  assert.equal(votes[0]!.choice, 0);
  assert.equal(
    new Set(
      draw(
        [
          { discordId: member, choice: 2 },
          { discordId: other, choice: 1 },
        ],
        10,
      ),
    ).size,
    2,
  );
});
test("cópia preserva regras, omite credenciais e nunca repete uma enquete", async () => {
  const id = await snapshot(
    db,
    guildId,
    "BACKUP",
    "fixture",
    await config(db, guildId),
  );
  const rows = await db.communityRule.findMany({ where: { setId: id } });
  assert.ok(rows.some((r) => r.featureCode === "WORD"));
  assert.ok(rows.every((r) => r.featureCode !== "POLL"));
  assert.equal(
    (await request({ action: "restore", id, confirm: false })).status,
    400,
  );
  assert.equal(
    (await request({ action: "restore", id, confirm: true })).status,
    200,
  );
  assert.equal((await config(db, guildId)).all("WORD").length, 1);
});
test("feeds rejeitam entidades e links inseguros", () => {
  assert.equal(
    parseFeed(
      "<feed><entry><title>Teste</title><link href='https://example.org/1'/></entry></feed>",
    ).title,
    "Teste",
  );
  assert.throws(() => parseFeed("<!DOCTYPE x><x/>"));
  assert.throws(() =>
    parseFeed(
      "<rss><channel><item><link>file:///etc/test</link></item></channel></rss>",
    ),
  );
});
test("Pro liberado só pela fatura, chave isolada e revogada no reembolso", async () => {
  const sub = await db.subscription.create({
    data: {
      guildId,
      userId: (await db.user.findFirstOrThrow()).id,
      priceId: "nimbo-pro-1",
      status: "AUTHORIZED",
    },
  });
  assert.equal((await config(db, guildId)).plan.premium, false);
  await db.billingInvoice.create({
    data: {
      id: "invoice",
      subscriptionId: sub.id,
      status: "approved",
      dueAt: new Date(),
      providerUpdatedAt: new Date(),
    },
  });
  const key = (await rule("API")).key!;
  const headers = { authorization: "Bearer " + key };
  assert.equal(
    (await fetch(url + "integrations/community", { headers })).status,
    200,
  );
  assert.equal(
    (await fetch(url + "integrations/community", { headers, method: "POST" }))
      .status,
    403,
  );
  assert.ok(!(await (await request()).text()).includes(key));
  const c = await config(db, guildId);
  assert.equal(cap(c.plan, "COMMAND"), Infinity);
  await rule("PDF");
  const pdf = await fetch(url + "guilds/" + guildId + "/community/report.pdf");
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-type")!, /pdf/);
  await db.billingInvoice.update({
    where: { id: "invoice" },
    data: { status: "refunded" },
  });
  assert.equal(
    (await fetch(url + "integrations/community", { headers })).status,
    403,
  );
  assert.equal((await config(db, guildId)).has("API"), false);
  assert.ok(
    await db.communityRule.count({
      where: { set: live(guildId), featureCode: "API" },
    }),
  );
});

test("tickets privados validam o painel, isolamento, duplicidade e encerramento", async () => {
  const panel = await rule("TICKET", { channelId, label: "Atendimento" });
  const runtime = new CommunityRuntime(
    new SettingsRepository(db),
    client,
    () => {},
    true,
  );
  await runtime.tick();
  const c = await config(db, guildId);
  const events: string[] = [];
  const thread = {
    id: "666666666666666666",
    members: { add: async (id: string) => events.push(id) },
    send: async () => ({ id: "mensagem-teste" }),
    isThread: () => true,
    setArchived: async () => events.push("encerrado"),
  };
  Object.assign(textChannel, {
    threads: {
      create: async (opts: any) => {
        assert.equal(opts.type, ChannelType.PrivateThread);
        assert.equal(opts.invitable, false);
        return thread;
      },
    },
  });
  const i: any = {
    guild,
    guildId,
    user: { id: member },
    member: { permissions: { has: () => false } },
    channelId,
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    fields: { getTextInputValue: () => "Preciso de ajuda" },
    message: { id: "errada" },
    deferReply: async () => {},
    editReply: async () => {},
  };
  await assert.rejects(tickets(i, db, c, "open", panel.id, ""), /inválido/);
  await tickets(i, db, c, "submit", panel.id, "general");
  await assert.rejects(
    tickets(i, db, c, "submit", panel.id, "general"),
    /já possui/,
  );
  const ticket = await db.guildTicket.findFirstOrThrow({ where: { guildId } });
  const close = { ...i, channelId: thread.id, channel: thread };
  await assert.rejects(
    tickets({ ...close, user: { id: other } }, db, c, "close", ticket.id, ""),
    /Sem acesso/,
  );
  await tickets(close, db, c, "close", ticket.id, "");
  assert.deepEqual(events, [member, "encerrado"]);
  assert.ok(
    (await db.guildTicket.findUniqueOrThrow({ where: { id: ticket.id } }))
      .closedAt,
  );
});
test("entrada, falha de cargo temporário e retorno do membro com outro vínculo", async () => {
  await db.billingInvoice.update({
    where: { id: "invoice" },
    data: { status: "approved" },
  });
  const runtime = new CommunityRuntime(
    new SettingsRepository(db),
    client,
    () => {},
    true,
  );

  await rule("TEMP_ROLE", { roleId: other, value: 5 });
  let denied = true,
    removed = 0;
  const m: any = {
    guild,
    id: member,
    joinedTimestamp: Date.now(),
    user: { username: "Teste", bot: false, createdTimestamp: Date.now() - day },
    roles: {
      cache: new Map(),
      add: async () => {
        if (denied) throw Error("denied");
        m.roles.cache.set(other, true);
      },
      remove: async () => removed++,
    },
  };
  guild.roles.fetch = async () => ({
    id: other,
    guild,
    editable: true,
    permissions: { any: () => false },
  });
  guild.members.fetch = async () => m;
  await runtime.member(m, true);
  assert.equal(sent.at(-1).content, "Olá, Teste!");
  assert.equal(await db.communityJob.count({ where: { kind: "REMOVE" } }), 0);
  denied = false;
  await runtime.member(m, true);
  assert.equal(await db.communityJob.count({ where: { kind: "REMOVE" } }), 1);
  m.joinedTimestamp++;
  await db.communityJob.updateMany({
    where: { kind: "REMOVE" },
    data: { dueAt: new Date(0) },
  });
  await runtime.tick();
  assert.equal(removed, 0);
  m.roles.cache.clear();
  await runtime.member(m, true);
  await db.communityJob.updateMany({
    where: { kind: "REMOVE" },
    data: { dueAt: new Date(0) },
  });
  await runtime.tick();
  assert.equal(removed, 1);
});

test("filtros por cargo e verificação por frase, idade e pausa de raid", async () => {
  const runtime = new CommunityRuntime(
    new SettingsRepository(db),
    client,
    () => {},
    true,
  );
  await rule("ROLE_FILTER", { roleId: other, trigger: "palavra" });
  await rule("VERIFY", { channelId, roleId: other });
  await rule("VERIFY_TEXT", { label: "Li as regras" });
  await rule("VERIFY_AGE", { value: 7 });
  await rule("RAID", { channelId, value: 1 });
  await rule("RAID_LOCK", { value: 2 });
  await assert.rejects(rule("RAID_WINDOW", { value: 61 }), /numérico/);
  await runtime.tick();
  const c = await config(db, guildId);
  assert.equal(c.limit("PRIORITY"), 3);
  assert.ok(violates(c, channelId, "Palavra", new Set([other])));
  assert.ok(!violates(c, channelId, "Palavra"));
  const panel = c.one("VERIFY")!;
  let grants = 0;
  const m: any = {
    guild,
    id: member,
    user: { id: member, createdTimestamp: Date.now() - day },
    roles: { add: async () => grants++ },
  };
  const i: any = {
    guild,
    guildId,
    channelId,
    user: m.user,
    member: m,
    message: { id: panel.runtime!.messageId },
    customId: "community:verify:" + panel.id,
    inCachedGuild: () => true,
    isModalSubmit: () => true,
    isButton: () => false,
    isStringSelectMenu: () => false,
    fields: { getTextInputValue: () => "Li as regras" },
    deferReply: async () => {},
    editReply: async () => {},
    reply: async () => {},
  };
  await communityInteraction(i, db);
  assert.equal(grants, 0);
  m.user.createdTimestamp = Date.now() - 30 * day;
  await communityInteraction(
    { ...i, fields: { getTextInputValue: () => "outra" } },
    db,
  );
  assert.equal(grants, 0);
  await communityInteraction(i, db);
  assert.equal(grants, 1);
  await runtime.member(m, true);
  await communityInteraction(i, db);
  assert.equal(grants, 1);
});
