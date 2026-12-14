import type { PrismaClient, Prisma, User } from "../generated/prisma/client.js";
import { HttpError } from "../portal/auth.js";
import { accessFor } from "../portal/authorization.js";
import { can } from "../admin-permissions.js";
import type {
  PremiumRecoveryOverview,
  PremiumRecoveryResult,
} from "../portal/contracts.js";
import { addMonths } from "./period.js";
import { currentOffers, presentPlan } from "./catalog.js";
import { guildEntitlement } from "./entitlements.js";
import { GatewayError, safeCheckoutUrl } from "./gateway.js";
import type {
  PaymentGateway,
  RemoteInvoice,
  RemoteSubscription,
} from "./gateway.js";

function asDate(value: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new HttpError(502, "O provedor retornou uma data inválida.");
  return date;
}
export class BillingService {
  guildAuthorizer?: (user: User, guildId: string) => Promise<void>;
  refreshAccess?: (user: User) => Promise<void>;
  private syncing = new Map<string, Promise<string[]>>();
  constructor(
    readonly database: PrismaClient,
    readonly gateway: PaymentGateway,
  ) {}
  async authorize(user: User, guildId: string) {
    if (!(await this.database.guild.findUnique({ where: { id: guildId } })))
      throw new HttpError(404, "Servidor não encontrado.");
    if (this.guildAuthorizer) return this.guildAuthorizer(user, guildId);
    if (
      user.role !== "ADMIN" &&
      !(await this.database.guildAssignment.findUnique({
        where: { guildId_userId: { guildId, userId: user.id } },
      }))
    )
      throw new HttpError(403, "Este servidor está vinculado a outra conta.");
  }
  async checkout(
    user: User,
    guildId: string,
    planId: string,
    expectedPriceId: string,
    revision?: string,
  ) {
    await this.authorize(user, guildId);
    const payerEmail =
      (
        await this.database.userBillingContact.findUnique({
          where: { userId: user.id },
        })
      )?.email ?? user.email;
    if (!payerEmail)
      throw new HttpError(
        400,
        "Preencha seu email de cobrança em Minha conta antes de contratar um plano.",
      );
    if (!this.gateway.ready)
      throw new HttpError(
        503,
        "A cobrança ainda não foi configurada pela administração.",
      );
    const subscription = await this.database.$transaction(
      async (tx) => {
        const plan = await tx.plan.findUnique({
          where: { id: planId },
          include: currentOffers,
        });
        if (!plan?.active || plan.code === "FREE" || !plan.prices.length)
          throw new HttpError(400, "Escolha um plano premium disponível.");
        const price = plan.prices.find((row) => row.id === expectedPriceId);
        if (
          !price ||
          (revision !== undefined && presentPlan(plan).revision !== revision)
        )
          throw new HttpError(
            409,
            "O preço mudou. Atualize a página e confira o novo valor antes de assinar.",
          );
        const lease = await tx.subscriptionLease.upsert({
          where: { guildId },
          create: { guildId },
          update: {},
          include: { subscription: true },
        });
        if (lease.subscription) {
          if (
            lease.subscription.userId !== user.id ||
            lease.subscription.priceId !== price.id ||
            lease.subscription.status !== "PENDING" ||
            !lease.subscription.checkoutUrl
          )
            throw new HttpError(
              409,
              "Este servidor já tem uma assinatura ou tentativa em andamento. Consulte a cobrança existente.",
            );
          return lease.subscription;
        }
        const created = await tx.subscription.create({
          data: { guildId, userId: user.id, priceId: price.id },
        });
        await tx.subscriptionLease.update({
          where: { guildId },
          data: { subscriptionId: created.id },
        });
        await tx.auditEvent.create({
          data: {
            userId: user.id,
            guildId,
            action: "SUBSCRIPTION_CREATED",
            detail: `Assinatura do plano ${plan.name} iniciada, aguardando pagamento.`,
          },
        });
        return created;
      },
      { isolationLevel: "Serializable" },
    );
    if (subscription.checkoutUrl)
      return { checkoutUrl: subscription.checkoutUrl };
    const price = await this.database.planPrice.findUniqueOrThrow({
      where: { id: subscription.priceId },
      include: { plan: true },
    });
    try {
      const remote = await this.gateway.create({
        reference: subscription.id,
        reason: `Nimbo · ${price.plan.name} · ${guildId}`,
        email: payerEmail,
        amountCents: price.amountCents,
        everyMonths: price.everyMonths,
      });
      await this.applySubscription(remote);
      const checkoutUrl = safeCheckoutUrl(remote.init_point);
      if (!checkoutUrl)
        throw new HttpError(
          502,
          "O provedor ainda não retornou um checkout válido. Atualize a cobrança.",
        );
      return { checkoutUrl };
    } catch (error) {
      if (error instanceof GatewayError && error.definitive) {
        await this.database.$transaction(async (tx) => {
          await tx.subscription.update({
            where: { id: subscription.id },
            data: { status: "FAILED" },
          });
          await tx.subscriptionLease.updateMany({
            where: { subscriptionId: subscription.id },
            data: { subscriptionId: null },
          });
        });
      }
      throw error;
    }
  }
  async applySubscription(remote: RemoteSubscription) {
    const local = await this.database.subscription.findUnique({
      where: { id: remote.external_reference },
      include: { price: true },
    });
    if (!local) return null;
    const recurring = remote.auto_recurring;
    if (
      !remote.id ||
      (local.providerId && local.providerId !== remote.id) ||
      recurring.currency_id !== "BRL" ||
      Math.round(recurring.transaction_amount * 100) !==
        local.price.amountCents ||
      recurring.frequency !== local.price.everyMonths ||
      recurring.frequency_type !== "months"
    )
      throw new HttpError(
        502,
        "Os dados da assinatura não conferem com o contrato.",
      );
    const statuses = {
      pending: "PENDING",
      authorized: "AUTHORIZED",
      paused: "PAUSED",
      cancelled: "CANCELLED",
    } as const;
    if (!Object.hasOwn(statuses, remote.status))
      throw new HttpError(502, "Status de assinatura desconhecido.");
    const status = statuses[remote.status as keyof typeof statuses];
    const providerUpdatedAt = asDate(remote.last_modified);
    await this.database.$transaction(async (tx) => {
      const changed = await tx.subscription.updateMany({
        where: {
          id: local.id,
          OR: [
            { providerUpdatedAt: null },
            { providerUpdatedAt: { lt: providerUpdatedAt } },
          ],
        },
        data: {
          providerId: remote.id,
          status,
          providerUpdatedAt,
          checkoutUrl: safeCheckoutUrl(remote.init_point),
          lastSyncedAt: new Date(),
        },
      });
      if (changed.count) {
        if (status === "CANCELLED")
          await tx.subscriptionLease.updateMany({
            where: { subscriptionId: local.id },
            data: { subscriptionId: null },
          });
        await tx.auditEvent.create({
          data: {
            guildId: local.guildId,
            action: "SUBSCRIPTION_UPDATED",
            detail: `Assinatura atualizada pelo Mercado Pago (${remote.status}).`,
          },
        });
      }
    });
    return local.id;
  }
  async applyInvoice(remote: RemoteInvoice) {
    const local = await this.database.subscription.findUnique({
      where: { providerId: remote.preapproval_id },
      include: { price: true },
    });
    if (!local) return;
    if (
      remote.currency_id !== "BRL" ||
      Math.round(Number(remote.transaction_amount) * 100) !==
        local.price.amountCents
    )
      throw new HttpError(502, "O valor da fatura não confere com o contrato.");
    let status = "pending";
    let providerUpdatedAt = asDate(remote.last_modified);
    const paymentId =
      remote.payment?.id == null ? null : String(remote.payment.id);
    if (paymentId) {
      const payment = await this.gateway.payment(paymentId);
      if (
        String(payment.id) !== paymentId ||
        payment.currency_id !== "BRL" ||
        Math.round(payment.transaction_amount * 100) !== local.price.amountCents
      )
        throw new HttpError(502, "O pagamento não confere com a fatura.");
      status =
        (payment.transaction_amount_refunded ?? 0) > 0
          ? "refunded"
          : payment.status;
      const paymentDate = asDate(payment.date_last_updated);
      if (paymentDate > providerUpdatedAt) providerUpdatedAt = paymentDate;
    }
    const dueAt = asDate(remote.debit_date);
    const data = {
      subscriptionId: local.id,
      paymentId,
      status,
      dueAt,
      providerUpdatedAt,
    };
    await this.database.$transaction(async (tx) => {
      const old = await tx.billingInvoice.findUnique({
        where: { id: String(remote.id) },
      });
      if (
        old &&
        (old.subscriptionId !== local.id ||
          old.providerUpdatedAt >= providerUpdatedAt)
      )
        return;
      await tx.billingInvoice.upsert({
        where: { id: String(remote.id) },
        create: { id: String(remote.id), ...data },
        update: data,
      });
      if (!old || old.status !== status)
        await tx.auditEvent.create({
          data: {
            guildId: local.guildId,
            action: "INVOICE_UPDATED",
            detail: `Cobrança registrada pelo Mercado Pago (${status}).`,
          },
        });
    });
  }
  async authorizeRecovery(
    actorId: string,
    database: PrismaClient | Prisma.TransactionClient = this.database,
  ) {
    const actor = await database.user.findFirst({
      where: { id: actorId, role: "ADMIN", active: true, removedAt: null },
    });
    if (!actor || !can(await accessFor(database, actor), "PREMIUM_RECOVER"))
      throw new HttpError(403, "Seu cargo não permite recuperar o Premium.");
  }
  async recoveryOverview(
    actorId: string,
    guildId: string,
  ): Promise<PremiumRecoveryOverview> {
    await this.authorizeRecovery(actorId);
    if (!(await this.database.guild.findUnique({ where: { id: guildId } })))
      throw new HttpError(404, "Servidor não encontrado.");
    const subscriptions = await this.database.subscription.findMany({
      where: { guildId, price: { plan: { code: { not: "FREE" } } } },
      include: { price: { include: { plan: true } }, user: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    return {
      ready: this.gateway.ready,
      subscriptions: subscriptions.map((row) => ({
        id: row.id,
        planName: row.price.plan.name,
        payer: row.user.name,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
  async recoverPremium(
    actorId: string,
    guildId: string,
    subscriptionId: string,
    reason: string,
  ): Promise<PremiumRecoveryResult> {
    await this.authorizeRecovery(actorId);
    reason = reason.trim();
    if (reason.length < 10 || reason.length > 500)
      throw new HttpError(400, "Informe um motivo entre 10 e 500 caracteres.");
    const local = await this.database.subscription.findFirst({
      where: { id: subscriptionId, guildId },
      include: { price: { include: { plan: true } } },
    });
    if (!local)
      throw new HttpError(404, "Assinatura não encontrada neste servidor.");
    if (local.price.plan.code === "FREE")
      throw new HttpError(400, "Escolha uma assinatura Premium.");
    if (!this.gateway.ready)
      throw new HttpError(
        503,
        "Configure a integração de pagamentos antes de recuperar o Premium.",
      );

    // Reconsulta o provedor. Só faturas conferidas nesta operação podem justificar
    // a recuperação; um registro local antigo não substitui essa confirmação.
    const invoiceIds = await this.sync(local.id);
    return this.database.$transaction(
      async (tx) => {
        await this.authorizeRecovery(actorId, tx);
        const now = new Date();
        const invoices = await tx.billingInvoice.findMany({
          where: {
            id: { in: invoiceIds },
            subscriptionId: local.id,
            paymentId: { not: null },
            status: "approved",
            dueAt: { lte: now },
          },
          orderBy: { dueAt: "desc" },
        });
        const paid = invoices.find(
          (invoice) => addMonths(invoice.dueAt, local.price.everyMonths) > now,
        );
        if (!paid)
          throw new HttpError(
            409,
            "Nenhum pagamento aprovado com período vigente foi confirmado para esta assinatura. O Premium não foi concedido.",
          );
        const entitlement = await guildEntitlement(tx, guildId, now);
        if (!entitlement.premium)
          throw new HttpError(
            409,
            "O período pago não está vigente. Confira a cobrança antes de continuar.",
          );
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            guildId,
            action: "PREMIUM_RECOVERED",
            detail: `Recuperação conferida no Mercado Pago. Assinatura ${local.id}; fatura ${paid.id}; plano ${local.price.plan.name}; período pago até ${addMonths(paid.dueAt, local.price.everyMonths).toISOString()}. Motivo: ${reason}`,
          },
        });
        return { entitlement, invoiceId: paid.id };
      },
      { isolationLevel: "Serializable" },
    );
  }
  async sync(id: string): Promise<string[]> {
    const existing = this.syncing.get(id);
    if (existing) return existing;
    const running = this.reconcile(id).finally(() => this.syncing.delete(id));
    this.syncing.set(id, running);
    return running;
  }
  private async reconcile(id: string) {
    const local = await this.database.subscription.findUniqueOrThrow({
      where: { id },
    });
    const remote = local.providerId
      ? await this.gateway.subscription(local.providerId)
      : await this.gateway.find(local.id);
    if (!remote) {
      await this.database.subscription.update({
        where: { id },
        data: { lastSyncedAt: new Date() },
      });
      return [];
    }
    if (
      remote.external_reference !== local.id ||
      (local.providerId && remote.id !== local.providerId)
    )
      throw new HttpError(
        502,
        "A assinatura retornada pertence a outro contrato.",
      );
    await this.applySubscription(remote);
    const invoices = await this.gateway.invoices(remote.id);
    for (const invoice of invoices) {
      if (invoice.preapproval_id !== remote.id)
        throw new HttpError(502, "A fatura pertence a outra assinatura.");
      await this.applyInvoice(invoice);
    }
    await this.database.subscription.update({
      where: { id },
      data: { lastSyncedAt: new Date() },
    });
    return invoices.map((invoice) => String(invoice.id));
  }
  async cancel(user: User, id: string) {
    const local = await this.database.subscription.findUnique({
      where: { id },
    });
    if (!local) throw new HttpError(404, "Assinatura não encontrada.");
    if (local.userId !== user.id && user.role !== "ADMIN")
      throw new HttpError(
        403,
        "Somente o responsável pela assinatura pode cancelar a cobrança.",
      );
    await this.sync(id);
    const current = await this.database.subscription.findUniqueOrThrow({
      where: { id },
    });
    if (current.status === "CANCELLED") return;
    if (!current.providerId)
      throw new HttpError(
        409,
        "A tentativa ainda está em conciliação. Atualize a cobrança em alguns instantes.",
      );
    await this.gateway.cancel(current.providerId);
    await this.sync(id);
  }
  async poll() {
    if (!this.gateway.ready) return;
    const subscriptions = await this.database.subscription.findMany({
      where: { status: { not: "FAILED" } },
      orderBy: [{ lastSyncedAt: "asc" }, { createdAt: "asc" }],
      take: 20,
    });
    for (const subscription of subscriptions) {
      try {
        await this.sync(subscription.id);
      } catch {
        await this.database.subscription.update({
          where: { id: subscription.id },
          data: { lastSyncedAt: new Date() },
        });
        console.error(
          "[Nimbo] Conciliação pendente para uma assinatura. Nova tentativa automática em breve.",
        );
      }
    }
  }
}
