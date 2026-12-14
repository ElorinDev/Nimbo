import { listCommandPlans, saveCommands } from "./commands.js";
import { createHash, randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { User } from "../generated/prisma/client.js";
import { HttpError, text } from "../portal/auth.js";
import {
  currentOffers,
  presentPlan,
  readLimits,
  readPrices,
} from "./catalog.js";
import { activityCsv } from "./export.js";
import type { BillingOverview } from "../portal/contracts.js";
import { BillingService } from "./service.js";
import { verifyWebhook } from "./gateway.js";
import { addMonths } from "./period.js";
import { guildEntitlement } from "./entitlements.js";

function account(response: Response, admin = false): User {
  const user = response.locals.user as User | undefined;
  if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
  if (admin && user.role !== "ADMIN")
    throw new HttpError(403, "Esta ação está disponível para a administração.");
  return user;
}
export function registerWebhook(
  app: Express,
  billing: BillingService,
  secret: string,
) {
  app.post(
    "/api/webhooks/mercado-pago",
    rateLimit({
      windowMs: 60000,
      limit: 180,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (request, response) => {
      const id =
        typeof request.query["data.id"] === "string"
          ? request.query["data.id"]
          : "";
      const topic = request.body?.type;
      const signature = request.get("x-signature") ?? "";
      const requestId = request.get("x-request-id") ?? "";
      if (
        !/^[a-zA-Z0-9-]{1,191}$/u.test(id) ||
        !verifyWebhook(secret, id, requestId, signature) ||
        String(request.body?.data?.id).toLowerCase() !== id.toLowerCase()
      )
        throw new HttpError(401, "Notificação inválida.");
      if (!billing.gateway.ready)
        throw new HttpError(503, "Integração ainda não configurada.");
      if (
        ![
          "subscription_preapproval",
          "subscription_authorized_payment",
          "payment",
        ].includes(topic)
      ) {
        response.sendStatus(200);
        return;
      }
      const key = createHash("sha256")
        .update(`${topic}:${id}:${requestId}:${signature}`)
        .digest("hex");
      if (
        await billing.database.billingWebhook.findUnique({ where: { key } })
      ) {
        response.sendStatus(200);
        return;
      }
      if (topic === "subscription_preapproval") {
        const remote = await billing.gateway.subscription(id);
        if (remote.id.toLowerCase() !== id.toLowerCase())
          throw new HttpError(502, "Recurso divergente.");
        const localId = await billing.applySubscription(remote);
        if (localId) await billing.sync(localId);
      } else if (topic === "subscription_authorized_payment") {
        const remote = await billing.gateway.invoice(id);
        if (String(remote.id) !== id)
          throw new HttpError(502, "Recurso divergente.");
        const localId = await billing.applySubscription(
          await billing.gateway.subscription(remote.preapproval_id),
        );
        if (localId) await billing.applyInvoice(remote);
      } else {
        const invoice = await billing.database.billingInvoice.findUnique({
          where: { paymentId: id },
        });
        if (invoice) await billing.sync(invoice.subscriptionId);
        // Uma notificação de pagamento pode chegar antes da fatura. O tópico da
        // fatura e a conciliação periódica importam o vínculo de forma autenticada.
      }
      await billing.database.billingWebhook.upsert({
        where: { key },
        create: { key, topic, resourceId: id },
        update: {},
      });
      response.sendStatus(200);
    },
  );
}

export function registerBillingRoutes(app: Express, billing: BillingService) {
  const database = billing.database;
  app.get("/api/billing/commands", async (_request, response) => {
    account(response, true);
    response.json(await listCommandPlans(database));
  });
  app.patch("/api/billing/plans/:id/commands", async (request, response) => {
    const user = account(response, true);
    response.json(
      await saveCommands(
        database,
        user.id,
        String(request.params.id),
        request.body,
      ),
    );
  });
  app.get("/api/guilds/:id/premium-recovery", async (request, response) => {
    const user = account(response, true);
    response.json(
      await billing.recoveryOverview(user.id, String(request.params.id)),
    );
  });
  app.post(
    "/api/guilds/:id/premium-recovery",
    rateLimit({
      windowMs: 60000,
      limit: 12,
      legacyHeaders: false,
      keyGenerator: (_request, response) => account(response, true).id,
    }),
    async (request, response) => {
      const user = account(response, true);
      const body = request.body ?? {};
      if (
        Object.keys(body).some(
          (key) => !["subscriptionId", "reason"].includes(key),
        )
      )
        throw new HttpError(
          400,
          "Informe somente a assinatura e o motivo da recuperação.",
        );
      response.json(
        await billing.recoverPremium(
          user.id,
          String(request.params.id),
          text(body.subscriptionId),
          text(body.reason),
        ),
      );
    },
  );
  app.get("/api/billing", async (_request, response) => {
    const user = account(response);
    const admin = user.role === "ADMIN";
    await billing.refreshAccess?.(user);
    const guildWhere = admin
      ? {}
      : { assignments: { some: { userId: user.id } } };
    const subscriptionWhere = admin
      ? {}
      : { OR: [{ guild: guildWhere }, { userId: user.id }] };
    const plans = await database.plan.findMany({
      where: admin
        ? {}
        : {
            active: true,
            OR: [{ code: "FREE" }, { prices: { some: { current: true } } }],
          },
      include: currentOffers,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const ranks = new Map([
      ["FREE", 0],
      ["PLUS", 1],
      ["PRO", 2],
    ]);
    plans.sort((a, b) => (ranks.get(a.code) ?? 3) - (ranks.get(b.code) ?? 3));
    const subscriptions = await database.subscription.findMany({
      where: subscriptionWhere,
      include: { price: { include: { plan: true } }, user: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const invoices = await database.billingInvoice.findMany({
      where: { subscription: subscriptionWhere },
      include: {
        subscription: {
          select: {
            guildId: true,
            price: { select: { amountCents: true, everyMonths: true } },
          },
        },
      },
      orderBy: { dueAt: "desc" },
      take: 200,
    });
    const guilds = await database.guild.findMany({
      where: guildWhere,
      select: { id: true },
    });
    const result: BillingOverview = {
      ready: billing.gateway.ready,
      missing: admin ? billing.gateway.missing : [],
      features: (
        await database.feature.findMany({ orderBy: { code: "asc" } })
      ).map((feature) =>
        feature.code === "ACTIVITY_EXPORT"
          ? {
              ...feature,
              name: "Exportação em JSON",
              description: "Baixar eventos do servidor em um arquivo JSON.",
            }
          : feature,
      ),
      plans: plans.map(presentPlan),
      subscriptions: subscriptions.map((row) => ({
        id: row.id,
        guildId: row.guildId,
        planName: row.price.plan.name,
        status: row.status,
        amountCents: row.price.amountCents,
        everyMonths: row.price.everyMonths,
        payer: admin
          ? row.user.name
          : row.userId === user.id
            ? "Você"
            : "Outro responsável do servidor",
        canCancel: admin || row.userId === user.id,
        checkoutUrl:
          row.userId === user.id && row.status === "PENDING"
            ? row.checkoutUrl
            : null,
        createdAt: row.createdAt.toISOString(),
        lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
      })),
      invoices: invoices.map((row) => ({
        id: row.id,
        guildId: row.subscription.guildId,
        subscriptionId: row.subscriptionId,
        amountCents: row.subscription.price.amountCents,
        status: row.status,
        dueAt: row.dueAt.toISOString(),
        paidUntil: addMonths(
          row.dueAt,
          row.subscription.price.everyMonths,
        ).toISOString(),
      })),
      entitlements: await Promise.all(
        guilds.map(async (row) => ({
          guildId: row.id,
          ...(await guildEntitlement(database, row.id)),
        })),
      ),
    };
    response.json(result);
  });
  const savePlan = async (
    body: Record<string, unknown>,
    user: User,
    id?: string,
  ) => {
    const name = text(body.name),
      description = text(body.description);
    const active = body.active === true;
    const features = body.features;
    const validFeatures = await database.feature.findMany();
    if (
      !name ||
      name.length > 60 ||
      description.length > 300 ||
      typeof body.active !== "boolean" ||
      !Array.isArray(features) ||
      features.some(
        (code) =>
          typeof code !== "string" ||
          !validFeatures.some((feature) => feature.code === code),
      ) ||
      new Set(features).size !== features.length
    )
      throw new HttpError(
        400,
        "Preencha o nome, a descrição e os recursos do plano corretamente.",
      );
    return database.$transaction(
      async (tx) => {
        const old = id
          ? await tx.plan.findUnique({
              where: { id },
              include: currentOffers,
            })
          : null;
        if (id && !old) throw new HttpError(404, "Plano não encontrado.");
        const previous = old ? presentPlan(old) : undefined;
        if (body.revision !== undefined && body.revision !== previous?.revision)
          throw new HttpError(
            409,
            "O plano mudou durante a edição. Feche e reabra para conferir.",
          );
        if (old?.code === "FREE" && !active)
          throw new HttpError(400, "O plano Free deve permanecer disponível.");
        const prices = readPrices(body, previous);
        const limits = readLimits(body.limits, features, previous);
        const plan = old
          ? await tx.plan.update({
              where: { id: old.id },
              data: { name, description, active },
            })
          : await tx.plan.create({
              data: {
                code: `PREMIUM_${randomUUID()}`,
                name,
                description,
                active,
              },
            });
        await tx.planFeature.deleteMany({ where: { planId: plan.id } });
        if (features.length)
          await tx.planFeature.createMany({
            data: features.map((code) => ({
              planId: plan.id,
              featureCode: String(code),
              maxQuantity: limits[code] || null,
            })),
          });
        // Nunca alterar o valor, o período ou o ID de uma versão contratada.
        for (const offer of old?.prices ?? []) {
          if (prices.get(offer.everyMonths) === offer.amountCents) {
            prices.delete(offer.everyMonths);
          } else {
            await tx.planPrice.update({
              where: { id: offer.id },
              data: { current: null },
            });
          }
        }
        for (const [everyMonths, amountCents] of prices)
          await tx.planPrice.create({
            data: { planId: plan.id, everyMonths, amountCents, current: true },
          });
        await tx.auditEvent.create({
          data: {
            userId: user.id,
            action: "PLAN_UPDATED",
            detail: `Plano ${name} ${old ? "atualizado" : "criado"}. Preços anteriores preservados.`,
          },
        });
        return plan;
      },
      { isolationLevel: "Serializable" },
    );
  };
  app.post("/api/billing/plans", async (request, response) =>
    response
      .status(201)
      .json(await savePlan(request.body ?? {}, account(response, true))),
  );
  app.patch("/api/billing/plans/:id", async (request, response) =>
    response.json(
      await savePlan(
        request.body ?? {},
        account(response, true),
        String(request.params.id),
      ),
    ),
  );
  app.post(
    "/api/billing/checkout",
    rateLimit({ windowMs: 60000, limit: 12, legacyHeaders: false }),
    async (request, response) => {
      const user = account(response);
      if (request.body?.consent !== true)
        throw new HttpError(
          400,
          "Confirme o valor e a cobrança recorrente antes de continuar.",
        );
      response.json(
        await billing.checkout(
          user,
          text(request.body.guildId),
          text(request.body.planId),
          text(request.body.priceId),
          request.body.revision,
        ),
      );
    },
  );
  app.post("/api/billing/subscriptions/:id/sync", async (request, response) => {
    const user = account(response);
    const subscription = await database.subscription.findUnique({
      where: { id: String(request.params.id) },
    });
    if (!subscription) throw new HttpError(404, "Assinatura não encontrada.");
    if (subscription.userId !== user.id)
      await billing.authorize(user, subscription.guildId);
    await billing.sync(subscription.id);
    response.json({ success: true });
  });
  app.post(
    "/api/billing/subscriptions/:id/cancel",
    async (request, response) => {
      await billing.cancel(account(response), String(request.params.id));
      response.json({ success: true });
    },
  );
  app.get("/api/guilds/:id/activity/export", async (request, response) => {
    const user = account(response),
      guildId = String(request.params.id);
    await billing.authorize(user, guildId);
    const format = request.query.format ?? "json";
    if (format !== "json" && format !== "csv")
      throw new HttpError(400, "Formato inválido.");
    const code = format === "csv" ? "ACTIVITY_CSV" : "ACTIVITY_EXPORT";
    const entitlement = await guildEntitlement(database, guildId);
    if (!entitlement.features.includes(code))
      throw new HttpError(
        403,
        "A exportação de histórico está disponível nos planos que incluem este recurso.",
      );
    const events = await database.auditEvent.findMany({
      where: { guildId },
      orderBy: { createdAt: "desc" },
      take: entitlement.limits[code] ?? 1000,
      select: { action: true, detail: true, createdAt: true },
    });
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="nimbo-historico-${guildId.replace(/[^0-9]/gu, "")}.${format}"`,
    );
    response.setHeader("Cache-Control", "no-store");
    if (format === "csv") {
      response.type("text/csv").send(activityCsv(events));
      return;
    }
    response.json({ guildId, exportedAt: new Date().toISOString(), events });
  });
}
