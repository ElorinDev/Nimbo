import { randomInt } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  clockDate,
  day,
  digest,
  must,
  type Config,
  type Db,
} from "./config.js";

export function record(
  db: Db,
  guildId: string,
  discordId: string,
  kind: string,
  amount = 1,
  detail?: string,
  actorId?: string,
  ref?: string,
  productId?: string,
) {
  return db.memberEntry.create({
    data: {
      guildId,
      discordId,
      kind,
      amount,
      productId: productId ?? null,
      detail: detail ?? null,
      actorId: actorId ?? null,
      reference: ref ? digest(guildId + ":" + kind + ":" + ref) : null,
    },
  });
}
export async function total(
  db: Db,
  guildId: string,
  discordId: string,
  kind: string,
  since = new Date(0),
) {
  return (
    (
      await db.memberEntry.aggregate({
        where: { guildId, discordId, kind, createdAt: { gte: since } },
        _sum: { amount: true },
      })
    )._sum.amount ?? 0
  );
}
export async function rank(
  db: Db,
  guildId: string,
  kind = "XP",
  from = new Date(0),
  to = new Date(),
) {
  const rows = await db.memberEntry.groupBy({
    by: ["discordId"],
    where: { guildId, kind, createdAt: { gte: from, lt: to } },
    _sum: { amount: true },
    orderBy: [{ _sum: { amount: "desc" } }, { discordId: "asc" }],
    take: 10,
  });
  return rows.map((row) => ({
    member: row.discordId,
    points: row._sum.amount ?? 0,
  }));
}
export function level(xp: number) {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 100));
}
export async function rewardActivity(
  db: PrismaClient,
  guildId: string,
  id: string,
  c: Config,
  roles: string[],
  voice = false,
  now = new Date(),
) {
  const earning = c.has(voice ? "VOICE_XP" : "XP");
  const coins = !voice && c.has("WALLET") && c.one("ACTIVITY_REWARD");
  if (!earning && !coins) return;
  const stamp = clockDate(now);
  const multiplier =
    Math.max(
      1,
      ...c
        .all("MULTIPLIER")
        .filter((r) => roles.includes(r.roleId!))
        .map((r) => r.value!),
    ) * (c.has("DOUBLE_XP") ? 2 : 1);
  const ref =
    (voice ? "voice" : "chat") +
    ":" +
    id +
    ":" +
    Math.floor(now.getTime() / 60000);
  return db.$transaction(
    async (tx) => {
      if (earning)
        await record(
          tx,
          guildId,
          id,
          "XP",
          (voice ? 5 : 10) * multiplier,
          voice ? "Voz" : "Mensagem",
          undefined,
          ref,
        );
      if (coins)
        await record(
          tx,
          guildId,
          id,
          "COIN",
          coins.value!,
          "Atividade",
          undefined,
          ref,
        );
      if (!earning) return;
      if (c.has("WALLET")) {
        const today = await total(
          tx,
          guildId,
          id,
          "XP",
          new Date(stamp + "T03:00:00Z"),
        );
        const missions = [...c.all("MISSION"), ...c.all("QUEST")];
        for (const rule of missions) {
          if (rule.featureCode === "QUEST" && today < rule.value!) continue;
          const key = rule.id + ":" + id + ":" + stamp;
          const reference = digest(guildId + ":COIN:" + key);
          if (!(await tx.memberEntry.findUnique({ where: { reference } })))
            await record(
              tx,
              guildId,
              id,
              "COIN",
              rule.reward ?? rule.value!,
              rule.label ?? "Missão diária",
              undefined,
              key,
            );
        }
      }
      return total(tx, guildId, id, "XP");
    },
    { isolationLevel: "Serializable" },
  );
}
export async function transfer(
  db: Db,
  guildId: string,
  id: string,
  to: string,
  amount: number,
  ref: string,
) {
  must(
    Number.isSafeInteger(amount) &&
      amount > 0 &&
      amount <= 1000000 &&
      id !== to,
    "Confira o destinatário e o valor.",
  );
  must((await total(db, guildId, id, "COIN")) >= amount, "Saldo insuficiente.");
  await record(
    db,
    guildId,
    id,
    "COIN",
    -amount,
    "Transferência",
    to,
    ref + ":out",
  );
  await record(
    db,
    guildId,
    to,
    "COIN",
    amount,
    "Transferência",
    id,
    ref + ":in",
  );
}
export async function purchase(
  db: PrismaClient,
  guildId: string,
  id: string,
  c: Config,
  itemId: string,
  ref: string,
) {
  const item = [...c.all("STORE"), ...c.all("BUY_ROLE")].find(
    (row) => row.id === itemId,
  );
  must(c.has("WALLET") && item, "Escolha um item da loja.");
  await db.$transaction(
    async (tx) => {
      must(
        (await total(tx, guildId, id, "COIN")) >= item.value!,
        "Saldo insuficiente.",
      );
      if (item.roleId)
        must(
          !(await tx.memberEntry.findFirst({
            where: {
              guildId,
              discordId: id,
              kind: "PRODUCT",
              productId: item.id,
            },
          })),
          "Cargo já comprado.",
        );
      await record(
        tx,
        guildId,
        id,
        "COIN",
        -item.value!,
        item.label!,
        undefined,
        ref,
      );
      await record(
        tx,
        guildId,
        id,
        "PRODUCT",
        1,
        undefined,
        undefined,
        ref,
        item.id,
      );
    },
    { isolationLevel: "Serializable" },
  );
  return item;
}
export async function metric(
  db: Db,
  guildId: string,
  kind: string,
  amount = 1,
  now = new Date(),
) {
  const hour = new Date(now);
  hour.setUTCMinutes(0, 0, 0);
  const key = { guildId, kind, hour };
  await db.communityMetric.upsert({
    where: { guildId_hour_kind: key },
    create: { ...key, quantity: amount },
    update: { quantity: { increment: amount } },
  });
}
export async function summary(
  db: Db,
  guildId: string,
  c: Config,
  from = new Date(0),
  until = new Date(),
) {
  const kindDays: Record<string, number> = {};
  if (c.has("MESSAGES")) kindDays.messages = c.limit("MESSAGES");
  if (c.has("VOICE")) kindDays.voice = c.limit("VOICE");
  if (c.has("GROWTH"))
    kindDays.joins = kindDays.leaves = c.limit("MESSAGES") || 7;
  const series: Record<string, Record<string, number>> = {};
  const hours = Array<number>(24).fill(0);
  const totals: Record<string, number> = {};
  for (const [kind, days] of Object.entries(kindDays)) {
    const since = new Date(Math.max(from.getTime(), Date.now() - days * day));
    const rows = await db.communityMetric.findMany({
      where: { guildId, kind, hour: { gte: since, lt: until } },
    });
    for (const row of rows) {
      const date = clockDate(row.hour);
      const bucket = (series[date] ??= {});
      bucket[kind] = (bucket[kind] ?? 0) + row.quantity;
      totals[kind] = (totals[kind] ?? 0) + row.quantity;
      if (kind === "messages") {
        const h = (row.hour.getUTCHours() + 21) % 24;
        hours[h] = hours[h]! + row.quantity;
      }
    }
  }
  return {
    totals,
    series,
    peak:
      c.has("PEAK") && Math.max(...hours) > 0
        ? hours.indexOf(Math.max(...hours))
        : null,
  };
}
export function draw(
  votes: { discordId: string; choice: number }[],
  count: number,
) {
  const entries = votes.flatMap(
    (v) => Array(v.choice === 2 ? 2 : 1).fill(v.discordId) as string[],
  );
  const result = new Set<string>();
  while (entries.length && result.size < count) {
    const [id] = entries.splice(randomInt(entries.length), 1);
    result.add(id!);
  }
  return [...result];
}
export function calculate(input: string) {
  const m =
    /^(-?\d{1,12}(?:[.,]\d{1,6})?)\s*([+*/%-])\s*(-?\d{1,12}(?:[.,]\d{1,6})?)$/.exec(
      input,
    );
  must(m, "Exemplo: 12,50 * 4");
  const a = Number(m[1]!.replace(",", ".")),
    b = Number(m[3]!.replace(",", "."));
  const value = (
    { "+": a + b, "-": a - b, "*": a * b, "/": a / b, "%": a % b } as Record<
      string,
      number
    >
  )[m[2]!];
  must(value !== undefined && Number.isFinite(value), "Operação inválida.");
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 8 });
}
