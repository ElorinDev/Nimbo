import type { PrismaClient, Prisma } from "../generated/prisma/client.js";
import { limitsFor } from "./catalog.js";
import { addMonths } from "./period.js";

export async function guildEntitlement(
  database: PrismaClient | Prisma.TransactionClient,
  guildId: string,
  now = new Date(),
) {
  const invoices = await database.billingInvoice.findMany({
    where: {
      status: "approved",
      dueAt: { lte: now, gte: new Date(now.getTime() - 366 * 86400000) },
      subscription: { guildId },
    },
    include: {
      subscription: {
        include: {
          price: { include: { plan: { include: { features: true } } } },
        },
      },
    },
    orderBy: { dueAt: "desc" },
  });
  // O período e o valor vêm da versão imutável do preço contratado.
  // Não são duplicados nas faturas.
  const paid = invoices
    .map((invoice) => ({
      ...invoice,
      paidUntil: addMonths(
        invoice.dueAt,
        invoice.subscription.price.everyMonths,
      ),
    }))
    .filter((invoice) => invoice.paidUntil > now)
    .sort((a, b) => b.paidUntil.getTime() - a.paidUntil.getTime())[0];
  const plan =
    paid?.subscription.price.plan ??
    (await database.plan.findUnique({
      where: { code: "FREE" },
      include: { features: true },
    }));
  return {
    planId: plan?.id ?? "free",
    planName: plan?.name ?? "Free",
    premium: Boolean(paid),
    paidUntil: paid?.paidUntil.toISOString() ?? null,
    limits: limitsFor(plan?.features ?? []),
    features: plan?.features.map((feature) => feature.featureCode) ?? [
      "CUSTOM_PREFIX",
    ],
  };
}
