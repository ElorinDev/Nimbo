import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import { newSession } from "../src/portal/auth.js";
import { BillingService } from "../src/billing/service.js";
import { guildEntitlement } from "../src/billing/entitlements.js";
import { addMonths } from "../src/billing/period.js";
import { GatewayError } from "../src/billing/gateway.js";
import type {
  PaymentGateway,
  RemoteInvoice,
  RemotePayment,
  RemoteSubscription,
} from "../src/billing/gateway.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, "premium-recovery-"));
const url = databaseUrl(`file:${join(directory, "test.db")}`);
const database = createDatabase(url),
  repository = new SettingsRepository(database),
  server = createServer();
const accounts = new Map<string, { id: string; cookie: string }>();
const contracts = new Map<string, RemoteSubscription>();
const invoices = new Map<string, RemoteInvoice[]>();
const payments = new Map<string, RemotePayment>();
const guilds: { id: string; name: string; iconUrl: null; members: number }[] =
  [];
let origin = "",
  counter = 0,
  providerFailure = false,
  charged = 0;
const reason = "Pagamento aprovado, mas o servidor permaneceu no plano Free.";
const gateway: PaymentGateway = {
  ready: true,
  missing: [],
  async create() {
    charged++;
    throw new Error("A recuperação não pode criar cobranças.");
  },
  async subscription(id) {
    if (providerFailure) throw new GatewayError(false);
    const remote = contracts.get(id);
    if (!remote) throw new GatewayError(true);
    return structuredClone(remote);
  },
  async find(reference) {
    if (providerFailure) throw new GatewayError(false);
    return structuredClone(
      [...contracts.values()].find(
        (row) => row.external_reference === reference,
      ) ?? null,
    );
  },
  async invoices(id) {
    return structuredClone(invoices.get(id) ?? []);
  },
  async invoice(id) {
    return structuredClone(
      [...invoices.values()].flat().find((row) => String(row.id) === id)!,
    );
  },
  async payment(id) {
    return structuredClone(payments.get(id)!);
  },
  async cancel() {
    throw new Error("A recuperação não pode cancelar cobranças.");
  },
};
const billing = new BillingService(database, gateway);
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  role = "operador",
  area = "admin",
) {
  const response = await fetch(`${origin}/api/${area}${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: accounts.get(role)?.cookie ?? "",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
async function fixture(due = new Date()) {
  const index = ++counter,
    guildId = String(100000000000000000n + BigInt(index));
  await repository.get(guildId);
  guilds.push({
    id: guildId,
    name: `Comunidade ${index}`,
    iconUrl: null,
    members: 42,
  });
  await database.guildAssignment.create({
    data: { guildId, userId: accounts.get("cliente")!.id },
  });
  const subscription = await database.subscription.create({
    data: {
      guildId,
      userId: accounts.get("cliente")!.id,
      priceId: "nimbo-premium-test-price",
      providerId: `contract-${index}`,
      status: "PENDING",
    },
  });
  const stamp = new Date().toISOString();
  const remote: RemoteSubscription = {
    id: subscription.providerId!,
    external_reference: subscription.id,
    status: "authorized",
    last_modified: stamp,
    auto_recurring: {
      transaction_amount: 0.01,
      currency_id: "BRL",
      frequency: 1,
      frequency_type: "months",
    },
  };
  const invoice: RemoteInvoice = {
    id: `invoice-${index}`,
    preapproval_id: remote.id,
    currency_id: "BRL",
    transaction_amount: 0.01,
    debit_date: due.toISOString(),
    last_modified: stamp,
    payment: { id: `payment-${index}`, status: "approved" },
  };
  const payment: RemotePayment = {
    id: invoice.payment!.id!,
    status: "approved",
    currency_id: "BRL",
    transaction_amount: 0.01,
    date_last_updated: stamp,
  };
  contracts.set(remote.id, remote);
  invoices.set(remote.id, [invoice]);
  payments.set(String(payment.id), payment);
  return {
    guildId,
    subscription,
    remote,
    invoice,
    payment,
    path: `/guilds/${guildId}/premium-recovery`,
  };
}
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  for (const role of [
    "administrador",
    "gerencia",
    "suporte",
    "financeiro",
    "auditor",
    "sem-cargo",
    "cliente",
  ]) {
    const session = newSession(),
      client = role === "cliente";
    const user = await database.user.create({
      data: {
        name: role,
        role: client ? "CLIENT" : "ADMIN",
        adminRoleId: client || role === "sem-cargo" ? null : role,
        sessions: {
          create: { tokenHash: session.hash, expiresAt: session.expiresAt },
        },
      },
    });
    accounts.set(role, {
      id: user.id,
      cookie: `nimbo_${client ? "client" : "admin"}_session=${session.token}`,
    });
  }
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  server.on(
    "request",
    createPortalApp({
      database,
      repository,
      billing,
      origin,
      development: false,
      bot: {
        status: () => ({
          online: true,
          configured: true,
          name: "QA",
          latency: 0,
          uptimeSeconds: 0,
          prefixCommandsEnabled: true,
          inviteUrl: null,
        }),
        guilds: () => guilds,
      },
    }),
  );
});
beforeEach(async () => {
  const session = newSession();
  const operator = await database.user.create({
    data: {
      name: "Atendente da recuperação",
      role: "ADMIN",
      adminRoleId: "suporte",
      sessions: {
        create: { tokenHash: session.hash, expiresAt: session.expiresAt },
      },
    },
  });
  accounts.set("operador", {
    id: operator.id,
    cookie: `nimbo_admin_session=${session.token}`,
  });
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(`${work}${sep}`));
  rmSync(directory, { recursive: true, force: true });
});

test("Administrador, Gerência e Suporte recuperam Premium sem conceder gestão financeira ao Suporte", async () => {
  for (const role of ["administrador", "gerencia", "suporte"]) {
    const row = await fixture();
    const overview = await request(row.path, "GET", undefined, role);
    assert.equal(overview.status, 200);
    assert.equal(overview.data.subscriptions.length, 1);
    assert.equal(overview.data.subscriptions[0].id, row.subscription.id);
    assert.equal(
      (await guildEntitlement(database, row.guildId)).premium,
      false,
    );
    const recovered = await request(
      row.path,
      "POST",
      { subscriptionId: row.subscription.id, reason },
      role,
    );
    assert.equal(recovered.status, 200, JSON.stringify(recovered.data));
    assert.equal(recovered.data.entitlement.premium, true);
    assert.equal(recovered.data.invoiceId, row.invoice.id);
    const event = await database.auditEvent.findFirstOrThrow({
      where: { guildId: row.guildId, action: "PREMIUM_RECOVERED" },
    });
    assert.equal(event.userId, accounts.get(role)!.id);
    assert.ok(event.detail.includes(reason));
    assert.ok(event.detail.includes(String(row.invoice.id)));
    const client = await request(
      "/overview",
      "GET",
      undefined,
      "cliente",
      "client",
    );
    assert.equal(
      client.data.guilds.find(
        (guild: { id: string }) => guild.id === row.guildId,
      ).entitlement.premium,
      true,
    );
  }
  assert.equal((await request("/billing")).status, 403);
  assert.equal((await request("/billing/plans", "POST", {})).status, 403);
  assert.equal(charged, 0);
});

test("outros cargos, clientes e visitantes não consultam nem executam a recuperação", async () => {
  const row = await fixture(),
    body = { subscriptionId: row.subscription.id, reason };
  for (const role of ["financeiro", "auditor", "sem-cargo"]) {
    assert.equal((await request(row.path, "GET", undefined, role)).status, 403);
    assert.equal((await request(row.path, "POST", body, role)).status, 403);
  }
  assert.equal(
    (await request(row.path, "GET", undefined, "visitante")).status,
    401,
  );
  assert.equal(
    (await request(row.path, "POST", body, "cliente", "client")).status,
    403,
  );
  assert.equal(
    (await request(row.path, "GET", undefined, "cliente", "client")).status,
    403,
  );
  assert.equal((await guildEntitlement(database, row.guildId)).premium, false);
});

test("repetições e chamadas concorrentes não duplicam fatura nem prolongam o período pago", async () => {
  const row = await fixture(),
    body = { subscriptionId: row.subscription.id, reason };
  const results = await Promise.all([
    request(row.path, "POST", body),
    request(row.path, "POST", body),
  ]);
  assert.deepEqual(
    results.map((value) => value.status),
    [200, 200],
  );
  const repeated = await request(row.path, "POST", body);
  assert.equal(repeated.status, 200);
  assert.equal(
    repeated.data.entitlement.paidUntil,
    addMonths(new Date(row.invoice.debit_date), 1).toISOString(),
  );
  assert.equal(
    await database.billingInvoice.count({
      where: { subscriptionId: row.subscription.id },
    }),
    1,
  );
  assert.equal(charged, 0);
});

test("autorização recorrente e pagamentos pendentes, recusados, reembolsados ou contestados não liberam Premium", async () => {
  for (const status of [
    "pending",
    "in_process",
    "rejected",
    "refunded",
    "charged_back",
    "cancelled",
    "partial-refund",
    "without-payment",
  ]) {
    const row = await fixture();
    row.payment.status = status === "partial-refund" ? "approved" : status;
    if (status === "partial-refund")
      row.payment.transaction_amount_refunded = 0.01;
    if (status === "without-payment") delete row.invoice.payment;
    const result = await request(row.path, "POST", {
      subscriptionId: row.subscription.id,
      reason,
    });
    assert.equal(result.status, 409, status);
    assert.equal(
      (await guildEntitlement(database, row.guildId)).premium,
      false,
      status,
    );
    assert.equal(
      await database.auditEvent.count({
        where: { guildId: row.guildId, action: "PREMIUM_RECOVERED" },
      }),
      0,
    );
  }
});

test("períodos expirados ou futuros não são convertidos em novos períodos gratuitos", async () => {
  for (const due of [addMonths(new Date(), -2), addMonths(new Date(), 1)]) {
    const row = await fixture(due);
    assert.equal(
      (
        await request(row.path, "POST", {
          subscriptionId: row.subscription.id,
          reason,
        })
      ).status,
      409,
    );
    assert.equal(
      (await guildEntitlement(database, row.guildId)).premium,
      false,
    );
  }
});

test("o servidor é validado e o formulário não aceita plano, preço, prazo ou confirmação de pagamento arbitrários", async () => {
  const first = await fixture(),
    second = await fixture();
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: second.subscription.id,
        reason,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: first.subscription.id,
        reason: "curto",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: first.subscription.id,
        reason: "x".repeat(501),
      })
    ).status,
    400,
  );
  for (const key of [
    "guildId",
    "planId",
    "amountCents",
    "paidUntil",
    "approved",
  ]) {
    assert.equal(
      (
        await request(first.path, "POST", {
          subscriptionId: first.subscription.id,
          reason,
          [key]: true,
        })
      ).status,
      400,
    );
  }
  first.payment.transaction_amount = 10;
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: first.subscription.id,
        reason,
      })
    ).status,
    502,
  );
  assert.equal(
    (await guildEntitlement(database, first.guildId)).premium,
    false,
  );
  assert.equal(
    (await guildEntitlement(database, second.guildId)).premium,
    false,
  );
});

test("contratos e faturas de outro servidor retornados pelo provedor são recusados", async () => {
  const first = await fixture(),
    second = await fixture();
  first.remote.external_reference = second.subscription.id;
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: first.subscription.id,
        reason,
      })
    ).status,
    502,
  );
  first.remote.external_reference = first.subscription.id;
  first.invoice.preapproval_id = second.remote.id;
  assert.equal(
    (
      await request(first.path, "POST", {
        subscriptionId: first.subscription.id,
        reason,
      })
    ).status,
    502,
  );
  assert.equal(
    (await guildEntitlement(database, first.guildId)).premium,
    false,
  );
  assert.equal(
    (await guildEntitlement(database, second.guildId)).premium,
    false,
  );
});

test("integração incompleta e falha do provedor não concedem Premium", async () => {
  const row = await fixture(),
    body = { subscriptionId: row.subscription.id, reason };
  gateway.ready = false;
  try {
    assert.equal((await request(row.path, "POST", body)).status, 503);
  } finally {
    gateway.ready = true;
  }
  providerFailure = true;
  try {
    assert.equal((await request(row.path, "POST", body)).status, 502);
  } finally {
    providerFailure = false;
  }
  assert.equal((await guildEntitlement(database, row.guildId)).premium, false);
});

test("tentativa com vínculo local incompleto é recuperada pela referência original", async () => {
  const row = await fixture();
  await database.subscription.update({
    where: { id: row.subscription.id },
    data: { providerId: null, status: "CREATING" },
  });
  assert.equal(
    (
      await request(row.path, "POST", {
        subscriptionId: row.subscription.id,
        reason,
      })
    ).status,
    200,
  );
  assert.equal((await guildEntitlement(database, row.guildId)).premium, true);
});

test("uma nova confirmação de reembolso revoga o Premium sem permitir recuperação indevida", async () => {
  const row = await fixture(),
    body = { subscriptionId: row.subscription.id, reason };
  assert.equal((await request(row.path, "POST", body)).status, 200);
  row.payment.status = "refunded";
  row.payment.date_last_updated = new Date(Date.now() + 1000).toISOString();
  assert.equal((await request(row.path, "POST", body)).status, 409);
  assert.equal((await guildEntitlement(database, row.guildId)).premium, false);
});

test("revogar a permissão do cargo afeta a sessão aberta e a chamada direta ao serviço", async () => {
  const row = await fixture();
  await database.adminRolePermission.delete({
    where: {
      roleId_permissionCode: {
        roleId: "suporte",
        permissionCode: "PREMIUM_RECOVER",
      },
    },
  });
  try {
    assert.equal((await request(row.path)).status, 403);
    assert.equal(
      (
        await request(row.path, "POST", {
          subscriptionId: row.subscription.id,
          reason,
        })
      ).status,
      403,
    );
    await assert.rejects(
      billing.recoverPremium(
        accounts.get("suporte")!.id,
        row.guildId,
        row.subscription.id,
        reason,
      ),
      /cargo não permite/,
    );
    assert.equal(
      (await guildEntitlement(database, row.guildId)).premium,
      false,
    );
  } finally {
    await database.adminRolePermission.create({
      data: { roleId: "suporte", permissionCode: "PREMIUM_RECOVER" },
    });
  }
});
