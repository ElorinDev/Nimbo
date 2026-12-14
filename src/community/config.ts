import type {
  Prisma,
  PrismaClient,
  CommunityRule,
  RuleRuntime,
} from "../generated/prisma/client.js";
import type { GuildEntitlement } from "../portal/contracts.js";
import { guildEntitlement } from "../billing/entitlements.js";
import { HttpError } from "../portal/auth.js";
import { modules, inherited } from "./modules.js";
import { createHash, randomBytes } from "node:crypto";

export type Db = PrismaClient | Prisma.TransactionClient;
export type Rule = CommunityRule & { runtime: RuleRuntime | null };
export const day = 86400000;
export const clockDate = (d = new Date()) =>
  new Date(d.getTime() - 10800000).toISOString().slice(0, 10);
export const snow = /^\d{17,20}$/;
export const fail = (message: string, status = 400): never => {
  throw new HttpError(status, message);
};
export function must(
  value: unknown,
  message: string,
  status = 400,
): asserts value {
  if (!value) fail(message, status);
}
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("hex");
export const live = (guildId: string) => ({
  guildId,
  kind: "LIVE",
  name: "Nimbo",
});
export const many = new Set([
  "WORD",
  "FILTER",
  "ROLE_FILTER",
  "AUTO_ROLE",
  "ROLE_PANEL",
  "ROLE_CONDITION",
  "TEMP_ROLE",
  "COUNT",
  "PERMISSIONS",
  "TICKET",
  "CATEGORY",
  "TICKET_FORM",
  "LEVEL_ROLE",
  "MULTIPLIER",
  "SEASON",
  "ACHIEVEMENT",
  "STORE",
  "BUY_ROLE",
  "QUEST",
  "GIVEAWAY",
  "POLL",
  "COMMAND",
  "REPLY",
  "SCHEDULE",
  "REPEAT",
  "EMBED",
  "CONDITION",
  "WEBHOOK",
  "YOUTUBE",
  "TWITCH",
  "RSS",
]);
export const credential = (code: string) => ["WEBHOOK", "API"].includes(code);
export const oneShot = new Set(["SCHEDULE", "GIVEAWAY", "POLL", "EMBED"]);
export function cap(plan: GuildEntitlement, code: string) {
  if (!plan.features.includes(code)) return 0;
  const n = plan.limits[code];
  return n === 0 ? Infinity : (n ?? 1);
}
export function selectRules(
  plan: GuildEntitlement,
  rows: Rule[],
  now = new Date(),
) {
  const active = new Map<string, Rule[]>();
  for (const row of rows) {
    const code = row.featureCode;
    if (
      !modules[code] ||
      !plan.features.includes(code) ||
      row.removedAt ||
      row.runtime?.status === "DONE"
    )
      continue;
    const list = active.get(code) ?? [];
    if (list.length >= (many.has(code) ? cap(plan, code) : 1)) continue;
    if (code === "AUTO_PUNISH" && row.value! > cap(plan, code)) continue;
    if (
      code === "GIVEAWAY" &&
      (!cap(plan, "WINNERS") || row.value! > cap(plan, "WINNERS"))
    )
      continue;
    if (
      (code === "GIVEAWAY" || code === "POLL") &&
      row.startsAt &&
      !plan.features.includes(
        code === "POLL" ? "SCHEDULE_POLL" : "SCHEDULE_DRAW",
      )
    )
      continue;
    if (
      ["DOUBLE_XP", "SEASON", "TOURNAMENT"].includes(code) &&
      (row.startsAt! > now || row.endsAt! <= now)
    )
      continue;
    if (code === "TICKET" && !cap(plan, "OPEN_LIMIT")) continue;
    list.push(row);
    active.set(code, list);
  }
  return {
    plan,
    rows,
    all: (code: string) => active.get(code) ?? [],
    one: (code: string) => active.get(code)?.[0],
    has: (code: string) => active.has(code),
    limit: (code: string) => cap(plan, code),
  };
}
export type Config = ReturnType<typeof selectRules>;
export async function config(db: Db, guildId: string) {
  const rows = await db.communityRule.findMany({
    where: { set: live(guildId), removedAt: null },
    include: { runtime: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return selectRules(await guildEntitlement(db, guildId), rows);
}
export function normalize(
  body: Record<string, unknown>,
  plan: GuildEntitlement,
  now = new Date(),
) {
  const code = String(body.featureCode);
  const info = modules[code];
  must(
    info && plan.features.includes(code) && !inherited.has(code),
    "O plano não permite essa função.",
    403,
  );
  const fields = [...info.fields];
  const scheduled = code === "POLL" || code === "GIVEAWAY";
  if (scheduled && body.startsAt) {
    must(
      plan.features.includes(
        code === "POLL" ? "SCHEDULE_POLL" : "SCHEDULE_DRAW",
      ),
      "Agendamento indisponível.",
      403,
    );
    fields.push("startsAt");
  }
  const result: Prisma.CommunityRuleCreateManyInput = {
    featureCode: code,
    setId: "",
  };
  for (const key of fields) {
    const raw = body[key];
    const str = typeof raw === "string" ? raw.trim() : "";
    if (["value", "reward", "interval"].includes(key)) {
      const n = Number(raw);
      const max =
        code === "RAID_WINDOW"
          ? 60
          : code === "RAID_LOCK"
            ? 1440
            : key === "interval"
              ? 525600
              : code === "MULTIPLIER"
                ? 10
                : code === "GIVEAWAY"
                  ? cap(plan, "WINNERS")
                  : code === "AUTO_PUNISH"
                    ? cap(plan, code)
                    : 100000;
      must(
        (typeof raw === "string" || typeof raw === "number") &&
          Number.isSafeInteger(n) &&
          n >= (key === "interval" ? 5 : 1) &&
          n <= max,
        "Confira o valor numérico e o limite do plano.",
      );
      Object.assign(result, { [key]: n });
    } else if (key.endsWith("At")) {
      const date = new Date(str);
      must(
        Number.isFinite(date.getTime()) &&
          date > now &&
          date.getTime() <= now.getTime() + 366 * day,
        "Informe uma data futura em até um ano.",
      );
      Object.assign(result, { [key]: date });
    } else {
      must(
        str &&
          str.length <= (key === "body" ? 1400 : key === "label" ? 70 : 190),
        "Preencha os campos respeitando o tamanho indicado.",
      );
      if (key.endsWith("Id")) must(snow.test(str), "ID do Discord inválido.");
      Object.assign(result, { [key]: str });
    }
  }
  if (result.startsAt && result.endsAt)
    must(
      result.endsAt > result.startsAt,
      "O fim precisa ocorrer depois do início.",
    );
  const token = result.trigger ?? "";
  if (code === "VERIFY_TEXT")
    must(result.label!.length <= 40, "Use uma frase de até 40 caracteres.");
  if (code === "YOUTUBE")
    must(/^UC[\w-]{22}$/.test(token), "Use o ID do canal iniciado por UC.");
  if (code === "TWITCH")
    must(
      /^\w{1,25}$/.test(token) &&
        process.env.TWITCH_CLIENT_ID &&
        process.env.TWITCH_CLIENT_SECRET,
      "Confira o canal e a integração Twitch da instalação.",
    );
  if (code === "RSS")
    must(allowedFeed(token), "Use uma URL de feed autorizada pelo operador.");
  if (code === "THEME")
    must(/^#[a-f0-9]{6}$/i.test(token), "Cor hexadecimal inválida.");
  if (code === "HOURS")
    must(
      /^(?:[01]\d|2[0-3])-(?:[01]\d|2[0-3])$/.test(token) &&
        token.slice(0, 2) !== token.slice(-2),
      "Informe horas diferentes no formato 09-18.",
    );
  if (code === "COMMAND")
    must(
      /^[\p{L}\d_-]{1,32}$/u.test(token) && token.toLowerCase() !== "ajuda",
      "Escolha uma palavra diferente de ajuda.",
    );
  if (code === "NICK")
    must(result.label!.length <= 32, "Use até 32 caracteres.");
  return result;
}
export function allowedFeed(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      !u.search &&
      (process.env.NIMBO_RSS_FEEDS ?? "")
        .split(",")
        .map((s) => s.trim())
        .includes(u.href)
    );
  } catch {
    return false;
  }
}
export async function createRule(
  db: Db,
  guildId: string,
  body: Record<string, unknown>,
) {
  const set = await db.communitySet.upsert({
    where: { guildId_kind_name: live(guildId) },
    create: live(guildId),
    update: {},
  });
  const c = await config(db, guildId);
  const data = normalize(body, c.plan);
  const code = data.featureCode;
  const previous = c.rows.filter(
    (r) => r.featureCode === code && r.runtime?.status !== "DONE",
  );
  if (code === "TICKET")
    must(c.limit("OPEN_LIMIT"), "O plano precisa definir tickets simultâneos.");
  if (code === "CLEAN_TIMER")
    must(c.has("CLEAN"), "Ative a limpeza antes do agendamento.");
  if (
    [
      "COMMAND",
      "REPLY",
      "CATEGORY",
      "TICKET_FORM",
      "STORE",
      "BUY_ROLE",
      "WORD",
    ].includes(code)
  )
    must(
      !previous.some(
        (r) =>
          (r.trigger ?? r.label)?.toLowerCase() ===
          (data.trigger ?? data.label)?.toLowerCase(),
      ),
      "Nome ou termo já cadastrado.",
      409,
    );
  must(
    previous.length < (many.has(code) ? c.limit(code) : 1),
    "Limite atingido. Remova uma regra antes de continuar.",
    409,
  );
  must(
    !previous.some((row) =>
      [
        "trigger",
        "channelId",
        "roleId",
        "label",
        "body",
        "value",
        "interval",
        "startsAt",
        "endsAt",
        "reward",
      ].every(
        (key) =>
          String(Reflect.get(row, key) ?? "").toLowerCase() ===
          String(Reflect.get(data, key) ?? "").toLowerCase(),
      ),
    ),
    "Regra já cadastrada.",
    409,
  );
  const key = credential(code) ? secret() : null;
  const rule = await db.communityRule.create({
    data: { ...data, setId: set.id },
  });
  await db.ruleRuntime.create({
    data: {
      ruleId: rule.id,
      status: "READY",
      nextAt:
        data.startsAt ??
        (code === "CLEAN_TIMER"
          ? new Date(Date.now() + data.interval! * 60000)
          : null),
      secretHash: key ? digest(key) : null,
    },
  });
  return { id: rule.id, key };
}
export async function snapshot(
  db: Db,
  guildId: string,
  kind: string,
  name: string,
  c: Config,
) {
  const code =
    kind === "MODEL" ? "TEMPLATE" : kind === "DAILY" ? "AUTO_BACKUP" : "BACKUP";
  must(c.has(code), "Ative o recurso de cópia antes de usar.", 403);
  const previous = await db.communitySet.findMany({
    where: { guildId, kind },
    orderBy: { createdAt: "desc" },
  });
  if (kind === "MODEL")
    must(previous.length < c.limit(code), "Limite de modelos atingido.", 409);
  else if (previous.length >= 7)
    await db.communitySet.deleteMany({
      where: { id: { in: previous.slice(6).map((r) => r.id) } },
    });
  const set = await db.communitySet.create({ data: { guildId, kind, name } });
  const rows = c.rows.filter(
    (r) => !credential(r.featureCode) && !oneShot.has(r.featureCode),
  );
  if (rows.length)
    await db.communityRule.createMany({
      data: rows.map(({ id, createdAt, removedAt, runtime, ...row }) => ({
        ...row,
        setId: set.id,
      })),
    });
  return set.id;
}
