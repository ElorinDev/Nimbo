import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { BillingService } from "../src/billing/service.js";
import { addMonths } from "../src/billing/period.js";
import {
  GatewayError,
  MercadoPagoGateway,
  safeCheckoutUrl,
  verifyWebhook,
} from "../src/billing/gateway.js";
import type {
  PaymentGateway,
  RemoteInvoice,
  RemotePayment,
  RemoteSubscription,
} from "../src/billing/gateway.js";
import { guildEntitlement } from "../src/billing/entitlements.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import type { PortalBot } from "../src/bot.js";
import { hashPassword } from "../src/portal/auth.js";
import type { User } from "../src/generated/prisma/client.js";

const workRoot = resolve("work");
mkdirSync(workRoot, { recursive: true });
const directory = mkdtempSync(join(workRoot, "billing-test-"));
const url = databaseUrl(`file:${join(directory, "test.db")}`);
const database = createDatabase(url);
const repository = new SettingsRepository(database);
const server = createServer();
const password = "Billing fixture 2026";
const secret = "fixture-webhook-secret";
const guildId = "111111111111111111",
  otherGuildId = "222222222222222222";
let origin = "",
  adminCookie = "",
  clientCookie = "",
  localId = "";
let client: User;
let created = 0;
let createError: Error | undefined;
let remote: RemoteSubscription;
let invoices: RemoteInvoice[] = [];
let payment: RemotePayment;
let renewalPayment: RemotePayment;
let stamp = Date.now() - 60000;
const nextStamp = () => new Date((stamp += 1000)).toISOString();
const gateway: PaymentGateway = {
  ready: true,
  missing: [],
  async create(input) {
    created++;
    if (createError) throw createError;
    remote = {
      id: "mp-subscription",
      external_reference: input.reference,
      status: "pending",
      last_modified: nextStamp(),
      init_point:
        "https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=mp-subscription",
      auto_recurring: {
        currency_id: "BRL",
        frequency: input.everyMonths,
        frequency_type: "months",
        transaction_amount: input.amountCents / 100,
      },
    };
    return structuredClone(remote);
  },
  async subscription() {
    return structuredClone(remote);
  },
  async find(reference) {
    return remote?.external_reference === reference
      ? structuredClone(remote)
      : null;
  },
  async invoices() {
    return structuredClone(invoices);
  },
  async invoice(id) {
    return structuredClone(invoices.find((row) => String(row.id) === id)!);
  },
  async payment(id) {
    return structuredClone(id === "789" ? renewalPayment : payment);
  },
  async cancel() {
    remote.status = "cancelled";
    remote.last_modified = nextStamp();
  },
};
const billing = new BillingService(database, gateway);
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
    { id: guildId, name: "QA A", members: 10, iconUrl: null },
    { id: otherGuildId, name: "QA B", members: 20, iconUrl: null },
  ],
};
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie = "",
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
const checkout = (extra = {}) =>
  request(
    "/client/billing/checkout",
    "POST",
    {
      guildId,
      planId: "nimbo-premium",
      priceId: "nimbo-premium-test-price",
      consent: true,
      ...extra,
    },
    clientCookie,
  );
async function webhook(
  topic: string,
  id: string,
  signatureOverride?: string,
  bodyId = id,
) {
  const requestId = "fixture-request",
    ts = "1704908010";
  const hash = createHmac("sha256", secret)
    .update(`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`)
    .digest("hex");
  return fetch(`${origin}/api/webhooks/mercado-pago?data.id=${id}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-request-id": requestId,
      "x-signature": signatureOverride ?? `ts=${ts},v1=${hash}`,
    },
    body: JSON.stringify({ type: topic, data: { id: bodyId } }),
  });
}
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await repository.get(guildId);
  await repository.get(otherGuildId);
  const passwordHash = await hashPassword(password);
  await database.user.create({
    data: {
      name: "Admin",
      email: "admin@nimbo.test",
      role: "ADMIN",
      adminRoleId: "administrador",
      credential: { create: { passwordHash } },
    },
  });
  client = await database.user.create({
    data: {
      name: "Cliente",
      email: "client@nimbo.test",
      credential: { create: { passwordHash } },
      assignments: { create: { guildId } },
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
      webhookSecret: secret,
      origin,
      development: false,
    }),
  );
  adminCookie = (
    await request("/admin/auth/login", "POST", {
      email: "admin@nimbo.test",
      password,
    })
  ).cookie;
  clientCookie = (
    await request("/client/auth/login", "POST", {
      email: "client@nimbo.test",
      password,
    })
  ).cookie;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(`${workRoot}${sep}`));
  rmSync(directory, { recursive: true, force: true });
});

test("os dois acessos validam papéis, isolam cookies e não concedem administração aos clientes", async () => {
  assert.ok(adminCookie.startsWith("nimbo_admin_session="));
  assert.ok(clientCookie.startsWith("nimbo_client_session="));
  assert.equal(
    (
      await request("/admin/auth/login", "POST", {
        email: client.email,
        password,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/client/auth/login", "POST", {
        email: "admin@nimbo.test",
        password,
      })
    ).status,
    401,
  );
  assert.equal(
    (await request("/admin/session", "GET", undefined, clientCookie)).data.user,
    null,
  );
  assert.equal(
    (await request("/admin/overview", "GET", undefined, adminCookie)).status,
    200,
  );
  assert.equal(
    (await request("/client/overview", "GET", undefined, clientCookie)).data
      .guilds.length,
    1,
  );
  assert.equal(
    (await request("/client/billing/plans", "POST", {}, clientCookie)).status,
    403,
  );
  assert.equal((await request("/client/auth/setup", "POST", {})).status, 403);
});
test("servidores antigos começam Free e não exportam histórico premium", async () => {
  const plan = await guildEntitlement(database, guildId);
  assert.equal(plan.premium, false);
  assert.equal(plan.planName, "Free");
  assert.equal(
    (
      await request(
        `/client/guilds/${guildId}/activity/export`,
        "GET",
        undefined,
        clientCookie,
      )
    ).status,
    403,
  );
  const catalog = await request(
    "/client/billing",
    "GET",
    undefined,
    clientCookie,
  );
  assert.equal(
    catalog.data.plans.find((row: { code: string }) => row.code === "PREMIUM")
      .price.amountCents,
    1,
  );
  assert.deepEqual(
    catalog.data.entitlements.map((row: { guildId: string }) => row.guildId),
    [guildId],
  );
});
test("o checkout exige consentimento, vínculo ao servidor e preço atual", async () => {
  assert.equal((await checkout({ consent: false })).status, 400);
  assert.equal((await checkout({ guildId: otherGuildId })).status, 403);
  assert.equal((await checkout({ priceId: "preco-antigo" })).status, 409);
  assert.equal(created, 0);
});
test("primeiros checkouts concorrentes fazem uma única chamada ao provedor", async () => {
  const attempts = await Promise.all([checkout(), checkout()]);
  assert.ok(attempts.some((row) => row.status === 200));
  assert.ok(attempts.every((row) => [200, 409].includes(row.status)));
  assert.equal(created, 1);
  const row = await database.subscription.findFirstOrThrow();
  localId = row.id;
  assert.equal(row.status, "PENDING");
  assert.equal(await database.subscription.count(), 1);
  const repeated = await checkout();
  assert.equal(repeated.status, 200);
  assert.equal(created, 1);
  assert.equal((await guildEntitlement(database, guildId)).premium, false);
});
test("a autorização da recorrência sozinha não libera Premium", async () => {
  remote.status = "authorized";
  remote.last_modified = nextStamp();
  await billing.sync(localId);
  assert.equal(
    (await database.subscription.findUniqueOrThrow({ where: { id: localId } }))
      .status,
    "AUTHORIZED",
  );
  assert.equal((await guildEntitlement(database, guildId)).premium, false);
});
test("webhooks falsos ou com identificadores divergentes não alteram dados", async () => {
  assert.equal(
    (
      await webhook(
        "subscription_preapproval",
        remote.id,
        "ts=1704908010,v1=bad",
      )
    ).status,
    401,
  );
  assert.equal(
    (await webhook("subscription_preapproval", remote.id, undefined, "other"))
      .status,
    401,
  );
  assert.equal(await database.billingWebhook.count(), 0);
});
test("fatura paga ativa Premium, aparece na administração e reenvios não duplicam cobrança", async () => {
  const due = new Date();
  due.setUTCHours(0, 0, 0, 0);
  invoices = [
    {
      id: "123",
      preapproval_id: remote.id,
      currency_id: "BRL",
      transaction_amount: 0.01,
      debit_date: due.toISOString(),
      last_modified: nextStamp(),
      payment: { id: "456", status: "approved" },
    },
  ];
  payment = {
    id: "456",
    status: "approved",
    transaction_amount: 0.01,
    currency_id: "BRL",
    date_last_updated: nextStamp(),
  };
  assert.equal(
    (await webhook("subscription_authorized_payment", "123")).status,
    200,
  );
  assert.equal(
    (await webhook("subscription_authorized_payment", "123")).status,
    200,
  );
  assert.equal(await database.billingInvoice.count(), 1);
  assert.equal(await database.billingWebhook.count(), 1);
  assert.equal((await guildEntitlement(database, guildId)).premium, true);
  assert.equal((await guildEntitlement(database, otherGuildId)).premium, false);
  const admin = await request("/admin/billing", "GET", undefined, adminCookie);
  assert.equal(admin.data.subscriptions[0].payer, client.name);
  assert.equal(admin.data.invoices[0].status, "approved");
  assert.equal(
    (
      await request(
        `/client/guilds/${guildId}/activity/export`,
        "GET",
        undefined,
        clientCookie,
      )
    ).status,
    200,
  );
});
test("eventos antigos não revertem o estado mais recente e valores divergentes são recusados", async () => {
  await billing.applySubscription({
    ...remote,
    status: "pending",
    last_modified: new Date(0).toISOString(),
  });
  assert.equal(
    (await database.subscription.findUniqueOrThrow({ where: { id: localId } }))
      .status,
    "AUTHORIZED",
  );
  await assert.rejects(
    billing.applyInvoice({ ...invoices[0]!, transaction_amount: 999 }),
    /valor da fatura/u,
  );
  assert.equal(await database.billingInvoice.count(), 1);
});
test("alterar preço cria uma versão e preserva o valor das assinaturas existentes", async () => {
  const changed = await request(
    "/admin/billing/plans/nimbo-premium",
    "PATCH",
    {
      name: "Premium",
      description: "Teste",
      active: true,
      amountCents: 2990,
      everyMonths: 3,
      features: ["CUSTOM_PREFIX", "ACTIVITY_EXPORT"],
    },
    adminCookie,
  );
  assert.equal(changed.status, 200);
  const contract = await database.subscription.findUniqueOrThrow({
    where: { id: localId },
    include: { price: true },
  });
  assert.equal(contract.price.amountCents, 1);
  assert.equal(contract.price.everyMonths, 1);
  assert.equal((await checkout()).status, 409);
  assert.equal(
    (
      await request(
        "/admin/billing/plans/nimbo-free",
        "PATCH",
        { name: "Free", active: false, features: [] },
        adminCookie,
      )
    ).status,
    400,
  );
});
test("renovação recusada não estende o acesso e pagamento aprovado libera o próximo período", async () => {
  const dueAt = addMonths(new Date(invoices[0]!.debit_date), 1);
  const renewal: RemoteInvoice = {
    ...invoices[0]!,
    id: "124",
    debit_date: dueAt.toISOString(),
    last_modified: nextStamp(),
    payment: { id: "789", status: "rejected" },
  };
  renewalPayment = {
    ...payment,
    id: "789",
    status: "rejected",
    date_last_updated: nextStamp(),
  };
  await billing.applyInvoice(renewal);
  const nextPeriod = new Date(dueAt.getTime() + 86400000);
  assert.equal(
    (await guildEntitlement(database, guildId, nextPeriod)).premium,
    false,
  );
  renewalPayment.status = "approved";
  renewalPayment.date_last_updated = nextStamp();
  await billing.applyInvoice(renewal);
  assert.equal(
    (await guildEntitlement(database, guildId, nextPeriod)).premium,
    true,
  );
  invoices.push(renewal);
});

test("cancelamento impede novas cobranças e preserva o período pago", async () => {
  assert.equal(
    (
      await request(
        `/client/billing/subscriptions/${localId}/cancel`,
        "POST",
        {},
        clientCookie,
      )
    ).status,
    200,
  );
  assert.equal(remote.status, "cancelled");
  assert.equal((await guildEntitlement(database, guildId)).premium, true);
  assert.equal(
    (await database.subscriptionLease.findUniqueOrThrow({ where: { guildId } }))
      .subscriptionId,
    null,
  );
  assert.equal(
    (await guildEntitlement(database, guildId, addMonths(new Date(), 2)))
      .premium,
    false,
  );
});
test("reembolso confirmado revoga o Premium mesmo após cancelamento", async () => {
  payment.status = "refunded";
  payment.transaction_amount_refunded = 0.01;
  payment.date_last_updated = nextStamp();
  assert.equal((await webhook("payment", "456")).status, 200);
  assert.equal((await guildEntitlement(database, guildId)).premium, false);
});
test("indisponibilidade do provedor mantém a reserva para evitar cobranças duplicadas", async () => {
  createError = new GatewayError(false);
  const plan = await database.planPrice.findFirstOrThrow({
    where: { planId: "nimbo-premium" },
    orderBy: { createdAt: "desc" },
  });
  const data = { priceId: plan.id };
  assert.equal((await checkout(data)).status, 502);
  assert.equal((await checkout(data)).status, 409);
  assert.equal(created, 2);
  const lease = await database.subscriptionLease.findUniqueOrThrow({
    where: { guildId },
    include: { subscription: true },
  });
  assert.equal(lease.subscription?.status, "CREATING");
});
test("recursos removidos do Free são bloqueados também no bot e o slash permanece acessível", async () => {
  await repository.setMode(otherGuildId, "BOTH");
  await database.planFeature.delete({
    where: {
      planId_featureCode: {
        planId: "nimbo-free",
        featureCode: "CUSTOM_PREFIX",
      },
    },
  });
  assert.equal((await repository.get(otherGuildId)).mode, "BOTH");
  assert.equal((await repository.getForExecution(otherGuildId)).mode, "SLASH");
  await assert.rejects(
    repository.setMode(otherGuildId, "PREFIX"),
    /não inclui prefixo/u,
  );
});
test("calendário de recorrência, URLs externas e integração incompleta são tratados", () => {
  assert.equal(
    addMonths(new Date("2028-01-31T12:00:00Z"), 1).toISOString(),
    "2028-02-29T12:00:00.000Z",
  );
  assert.equal(
    safeCheckoutUrl("https://www.mercadopago.com.br.evil.example/pay"),
    null,
  );
  assert.equal(safeCheckoutUrl("javascript:alert(1)"), null);
  assert.equal(verifyWebhook(secret, "123", "request", "broken"), false);
  assert.equal(
    new MercadoPagoGateway("http://localhost:3000", "", "").ready,
    false,
  );
});

test("a API do Mercado Pago envia o contrato em BRL, pagina faturas e preserva falhas ambíguas", async () => {
  const originalFetch = globalThis.fetch;
  const requests: { url: string; method: string; body: any }[] = [];
  let failStatus = 0;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    requests.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer fixture-token",
    );
    if (failStatus)
      return new Response("provider failure", { status: failStatus });
    if (url.includes("authorized_payments/search")) {
      const offset = new URL(url).searchParams.get("offset");
      return Response.json({
        results:
          offset === "0"
            ? Array.from({ length: 100 }, (_, index) => ({
                ...invoices[0],
                id: String(index),
              }))
            : [{ ...invoices[0], id: "101" }],
        paging: { total: 101 },
      });
    }
    if (url.includes("preapproval/search"))
      return Response.json({ results: [remote] });
    return Response.json(remote);
  }) as typeof fetch;
  try {
    const realGateway = new MercadoPagoGateway(
      "https://nimbo.example",
      "fixture-token",
      secret,
    );
    await realGateway.create({
      reference: "fixture-ref",
      reason: "Nimbo",
      email: "test@example.test",
      amountCents: 1,
      everyMonths: 3,
    });
    assert.equal(requests[0]!.url, "https://api.mercadopago.com/preapproval");
    assert.deepEqual(requests[0]!.body.auto_recurring, {
      frequency: 3,
      frequency_type: "months",
      transaction_amount: 0.01,
      currency_id: "BRL",
    });
    assert.equal(requests[0]!.body.status, "pending");
    assert.equal(
      requests[0]!.body.back_url,
      "https://nimbo.example/clientes#billing",
    );
    assert.equal((await realGateway.invoices(remote.id)).length, 101);
    assert.equal(
      (await realGateway.find(remote.external_reference))?.id,
      remote.id,
    );
    await realGateway.cancel(remote.id);
    assert.deepEqual(requests.at(-1)?.body, { status: "cancelled" });
    failStatus = 400;
    await assert.rejects(
      realGateway.subscription(remote.id),
      (error) => error instanceof GatewayError && error.definitive,
    );
    failStatus = 503;
    await assert.rejects(
      realGateway.subscription(remote.id),
      (error) => error instanceof GatewayError && !error.definitive,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
