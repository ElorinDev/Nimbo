import { modules } from "../community/modules.js";
import { createHash } from "node:crypto";
import type {
  Plan,
  PlanFeature,
  PlanPrice,
} from "../generated/prisma/client.js";
import { HttpError } from "../portal/auth.js";
import type { BillingPlan } from "../portal/contracts.js";

export const currentOffers = {
  features: { orderBy: { featureCode: "asc" } },
  prices: { where: { current: true }, orderBy: { everyMonths: "asc" } },
} as const;

export const exportCodes = ["ACTIVITY_EXPORT", "ACTIVITY_CSV"];
function quantified(code: string) {
  return exportCodes.includes(code) || Boolean(modules[code]?.unit);
}
export function limitsFor(
  rows: Pick<PlanFeature, "featureCode" | "maxQuantity">[],
) {
  return Object.fromEntries(
    rows
      .filter((row) => quantified(row.featureCode))
      .map((row) => [
        row.featureCode,
        row.maxQuantity ?? (modules[row.featureCode]?.unlimited ? 0 : 1000),
      ]),
  );
}

export function presentPlan(
  plan: Plan & { features: PlanFeature[]; prices: PlanPrice[] },
): BillingPlan {
  const data = {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description,
    active: plan.active && (plan.code === "FREE" || plan.prices.length > 0),
    features: plan.features.map((row) => row.featureCode),
    limits: limitsFor(plan.features),
    prices: plan.prices.map(({ id, everyMonths, amountCents }) => ({
      id,
      everyMonths,
      amountCents,
    })),
  };
  return {
    ...data,
    price: data.prices[0] ?? null,
    revision: createHash("sha256").update(JSON.stringify(data)).digest("hex"),
  };
}

export function readLimits(
  input: unknown,
  features: string[],
  old?: BillingPlan,
) {
  if (input === undefined) input = {};
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new HttpError(400, "Limites inválidos.");
  const limits: Record<string, number> = {};
  for (const [code, value] of Object.entries(input)) {
    if (
      !features.includes(code) ||
      !quantified(code) ||
      !Number.isInteger(value) ||
      value < (modules[code]?.unlimited ? 0 : 1) ||
      value > (modules[code]?.max ?? 5000)
    )
      throw new HttpError(
        400,
        "Confira os limites e os recursos selecionados.",
      );
    limits[code] = value;
  }
  for (const code of features)
    if (quantified(code))
      limits[code] ??= old?.limits[code] ?? modules[code]?.initial ?? 1000;
  return limits;
}

export function readPrices(body: Record<string, unknown>, old?: BillingPlan) {
  const free = old?.code === "FREE";
  const single =
    body.amountCents !== undefined || body.everyMonths !== undefined;
  if (single && body.prices !== undefined)
    throw new HttpError(400, "Envie apenas uma lista de preços.");
  if (single && (old?.prices.length ?? 0) > 1)
    throw new HttpError(
      409,
      "Reabra o editor para configurar todos os períodos.",
    );
  const input = single ? [body] : (body.prices ?? []);
  if (
    !Array.isArray(input) ||
    input.length > 4 ||
    (free && input.length) ||
    (!free && !input.length && (body.active || !old || old.prices.length))
  )
    throw new HttpError(
      400,
      free ? "O Free não aceita cobranças." : "Informe os preços do plano.",
    );
  const prices = new Map<number, number>();
  for (const row of input) {
    if (
      !row ||
      ![1, 3, 6, 12].includes(row.everyMonths) ||
      prices.has(row.everyMonths) ||
      !Number.isInteger(row.amountCents) ||
      row.amountCents < 1 ||
      row.amountCents > 1000000
    )
      throw new HttpError(
        400,
        "Use um valor de R$ 0,01 a R$ 10.000,00 por período, sem repetições.",
      );
    prices.set(row.everyMonths, row.amountCents);
  }
  return prices;
}
