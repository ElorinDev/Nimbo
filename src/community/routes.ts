import { findCommand } from "../command-catalog.js";
import type { Express, Response } from "express";
import type {
  PrismaClient,
  User,
  CommunityRule,
} from "../generated/prisma/client.js";
import type { Guild } from "discord.js";
import type { PortalBot } from "../bot.js";
import { rateLimit } from "express-rate-limit";
import { HttpError } from "../portal/auth.js";
import {
  must,
  config,
  createRule,
  day,
  credential,
  live,
  oneShot,
  snapshot,
  digest,
  snow,
  type Db,
  type Config,
} from "./config.js";
import {
  resources,
  validateResources,
  channel,
  noMentions,
  type Resources,
} from "./discord.js";
import { rank, summary, total, record } from "./ledger.js";
import PDFDocument from "pdfkit";

export type CommunityPort = {
  guild: (id: string) => Guild | undefined;
  membersEnabled: boolean;
};
export function integrationRoutes(
  app: Express,
  db: PrismaClient,
  bot: PortalBot,
) {
  app.all(
    "/api/integrations/community",
    rateLimit({ windowMs: 60000, limit: 60, legacyHeaders: false }),
    async (req, res) => {
      const key = req.headers.authorization?.match(
        /^Bearer ([0-9a-f]{64})$/,
      )?.[1];
      must(key, "Acesso negado.", 401);
      const auth = await db.ruleRuntime.findUnique({
        where: { secretHash: digest(key) },
        include: { rule: { include: { set: true } } },
      });
      must(auth, "Acesso negado.", 401);
      const guildId = auth.rule.set.guildId;
      const c = await config(db, guildId);
      const code = req.method === "POST" ? "WEBHOOK" : "API";
      must(
        ["GET", "POST"].includes(req.method) &&
          c.all(code).some((r) => r.id === auth.ruleId),
        "Integração desativada.",
        403,
      );
      res.setHeader("Cache-Control", "no-store");
      if (code === "API") {
        res.json(await summary(db, guildId, c));
        return;
      }
      const guild = bot.community?.guild(guildId);
      must(guild, "Conexão indisponível.", 503);
      const content = req.body?.message;
      must(
        typeof content === "string" && content.trim() && content.length <= 1400,
        "Informe message.",
      );
      await channel(guild, auth.rule.channelId!).send({
        content,
        allowedMentions: noMentions,
      });
      res.json({ sent: true });
    },
  );
}
export async function report(db: Db, guildId: string, c: Config) {
  const data = await summary(db, guildId, c);
  const ranking = c.has("WEB_RANK") ? await rank(db, guildId) : [];
  const moderation = c.limit("MOD_DAYS")
    ? await db.memberEntry.findMany({
        where: {
          guildId,
          kind: {
            in: [
              "WARN",
              "BAN",
              "MUTE",
              "KICK",
              "TEMP_BAN",
              "CLEAN",
              "AUTO_PUNISH",
              "FILTER",
            ],
          },
          createdAt: { gte: new Date(Date.now() - c.limit("MOD_DAYS") * day) },
        },
        orderBy: { createdAt: "desc" },
        take: 80,
      })
    : [];
  const entries = c.has("PARTICIPATION")
    ? await db.communityRule.findMany({
        where: {
          set: live(guildId),
          featureCode: { in: ["GIVEAWAY", "POLL"] },
        },
        select: {
          label: true,
          _count: { select: { votes: true } },
          winners: { select: { discordId: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      })
    : [];
  const since = new Date(Date.now() - c.limit("TICKET_DAYS") * day);
  const agents =
    c.has("AGENTS") && c.limit("TICKET_DAYS")
      ? await db.guildTicket.groupBy({
          by: ["assigneeId"],
          where: { guildId, createdAt: { gte: since } },
          _count: { id: true },
          _avg: { rating: true },
        })
      : [];
  const tickets =
    c.has("DESK") && c.limit("TICKET_DAYS")
      ? await db.guildTicket.findMany({
          where: { guildId, createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : [];
  const balances =
    c.has("ECON_REPORT") && c.has("WALLET")
      ? await rank(db, guildId, "COIN")
      : [];
  const times = new Map<string, { minutes: number; count: number }>();
  if (agents.length && c.has("AGENT_TIMES")) {
    const closed = await db.guildTicket.findMany({
      where: {
        guildId,
        createdAt: { gte: since },
        closedAt: { not: null },
        assigneeId: { not: null },
      },
      select: { assigneeId: true, createdAt: true, closedAt: true },
    });
    for (const t of closed) {
      const a = times.get(t.assigneeId!) ?? { minutes: 0, count: 0 };
      a.minutes += (t.closedAt!.getTime() - t.createdAt.getTime()) / 60000;
      a.count++;
      times.set(t.assigneeId!, a);
    }
  }
  return {
    ...data,
    ranking,
    balances,
    moderation,
    entries,
    agents: agents.map((a) => {
      const time = times.get(a.assigneeId ?? "");
      return {
        ...a,
        minutes: time ? Math.round(time.minutes / time.count) : null,
      };
    }),
    tickets,
  };
}
export async function restore(
  db: Db,
  guildId: string,
  id: string,
  access: Resources,
  c: Config,
) {
  const copy = await db.communitySet.findFirst({
    where: { id, guildId, kind: { not: "LIVE" } },
    include: { rules: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  must(
    copy &&
      c.has(
        copy.kind === "MODEL"
          ? "TEMPLATE"
          : copy.kind === "DAILY"
            ? "AUTO_BACKUP"
            : "BACKUP",
      ),
    "Cópia indisponível.",
    403,
  );
  const keep = ["WEBHOOK", "API", ...oneShot];
  const now = new Date();
  await db.communityRule.updateMany({
    where: {
      set: live(guildId),
      featureCode: { notIn: keep },
      removedAt: null,
    },
    data: { removedAt: now },
  });
  for (const rule of copy.rules.sort(
    (a, b) =>
      Number(b.featureCode === "CLEAN") - Number(a.featureCode === "CLEAN"),
  )) {
    if ((rule.endsAt && rule.endsAt <= now) || keep.includes(rule.featureCode))
      continue;
    validateResources(rule, access);
    // Preserve active periods without extending them.
    const result = await createRule(db, guildId, {
      ...rule,
      startsAt:
        rule.startsAt && rule.startsAt < now
          ? new Date(now.getTime() + 60000).toISOString()
          : rule.startsAt?.toISOString(),
      endsAt: rule.endsAt?.toISOString(),
    });
    if (rule.startsAt && rule.startsAt < now)
      await db.communityRule.update({
        where: { id: result.id },
        data: { startsAt: rule.startsAt },
      });
  }
}
export function communityRoutes(
  app: Express,
  db: PrismaClient,
  bot: PortalBot,
  authorize: (u: User, id: string) => Promise<void>,
) {
  async function access(res: Response, guildId: string) {
    const user = res.locals.user as User | undefined;
    must(user?.role === "CLIENT", "Acesso exclusivo da área do cliente.", 403);
    await authorize(user, guildId);
    const discord = await db.discordAccount.findUnique({
      where: { userId: user.id },
      select: { discordId: true },
    });
    const guild = bot.community?.guild(guildId);
    must(discord && guild, "Conecte o Discord e o Nimbo a este servidor.", 403);
    const options = await resources(guild, discord.discordId);
    must(
      options.admin,
      "As automações exigem Administrador neste servidor do Discord.",
      403,
    );
    return { options, user, guild, actor: discord.discordId };
  }
  const root = "/api/guilds/:id/community";
  app.get(root, async (req, res) => {
    const id = String(req.params.id);
    const { options } = await access(res, id);
    const c = await config(db, id);
    const sets = await db.communitySet.findMany({
      where: { guildId: id, kind: { not: "LIVE" } },
      orderBy: { createdAt: "desc" },
    });
    res.json({
      options,
      membersEnabled: bot.community?.membersEnabled,
      contentEnabled: bot.status().prefixCommandsEnabled,
      rules: c.rows.map(({ runtime, ...row }) => ({
        ...row,
        status: runtime?.status,
        enabled: c.all(row.featureCode).some((r) => r.id === row.id),
      })),
      sets,
      stats: await report(db, id, c),
    });
  });
  app.get(root + "/report.pdf", async (req, res) => {
    const id = String(req.params.id);
    const { guild } = await access(res, id);
    const c = await config(db, id);
    must(c.has("PDF"), "Relatório indisponível.", 403);
    const data = await summary(db, id, c);
    res.attachment("nimbo-indicadores.pdf");
    const pdf = new PDFDocument({ margin: 48 });
    pdf.pipe(res);
    pdf
      .fontSize(20)
      .text("Nimbo  /  " + guild.name)
      .moveDown();
    pdf.fontSize(11).text("Atividade diária • Horário de Brasília").moveDown();
    pdf.text(
      "Data                Mensagens   Minutos em voz   Entradas   Saídas",
    );
    for (const date of Object.keys(data.series).sort()) {
      const row = data.series[date]!;
      pdf
        .font("Courier")
        .text(
          [
            date,
            row.messages ?? 0,
            row.voice ?? 0,
            row.joins ?? 0,
            row.leaves ?? 0,
          ]
            .map((v) => String(v).padEnd(12))
            .join(""),
        );
    }
    pdf.end();
  });
  app.get(root + "/tickets/:ticket", async (req, res) => {
    const id = String(req.params.id);
    await access(res, id);
    const c = await config(db, id);
    must(c.has("DESK") && c.limit("TICKET_DAYS"), "Acesso negado.", 403);
    const ticket = await db.guildTicket.findFirst({
      where: {
        id: String(req.params.ticket),
        guildId: id,
        createdAt: { gte: new Date(Date.now() - c.limit("TICKET_DAYS") * day) },
      },
      include: { messages: { orderBy: { createdAt: "desc" }, take: 100 } },
    });
    must(ticket, "Ticket indisponível.", 404);
    res.json(ticket.messages.reverse());
  });
  app.post(
    root,
    rateLimit({
      limit: 40,
      windowMs: 60000,
      legacyHeaders: false,
      keyGenerator: (_q, r) => r.locals.user?.id ?? "guest",
    }),
    async (req, res) => {
      const id = String(req.params.id);
      const { user, guild, options, actor } = await access(res, id);
      const body = req.body ?? {};
      const action = String(body.action);
      const ref = String(body.id ?? "");
      if (action === "reply") {
        const c = await config(db, id);
        must(
          c.has("DESK") &&
            c.limit("TICKET_DAYS") &&
            typeof body.body === "string" &&
            body.body.trim() &&
            body.body.length <= 1400,
          "Resposta indisponível.",
          403,
        );
        const ticket = await db.guildTicket.findFirst({
          where: {
            id: ref,
            guildId: id,
            closedAt: null,
            createdAt: {
              gte: new Date(Date.now() - c.limit("TICKET_DAYS") * day),
            },
          },
        });
        must(ticket?.threadId, "Ticket indisponível.");
        const thread = await guild.channels.fetch(ticket.threadId);
        must(
          thread?.isThread() && thread.guildId === id,
          "Conversa indisponível.",
        );
        const sent = await thread.send({
          content: "Equipe • <@" + actor + ">\n" + body.body,
          allowedMentions: noMentions,
        });
        await db.guildTicketMessage.create({
          data: {
            id: sent.id,
            ticketId: ticket.id,
            discordId: actor,
            body: body.body,
          },
        });
        res.json({ sent: true });
        return;
      }
      const result = await db.$transaction(
        async (tx) => {
          const c = await config(tx, id);
          let detail = action;
          let output: { id: string; key: string | null } | null = null;
          if (action === "create") {
            if (
              body.featureCode === "COMMAND" &&
              typeof body.trigger === "string"
            )
              must(
                !findCommand(body.trigger.trim().toLowerCase()),
                "Escolha uma palavra que não seja um comando nativo.",
              );
            output = await createRule(tx, id, body);
            const rule = await tx.communityRule.findUniqueOrThrow({
              where: { id: output.id },
            });
            validateResources(rule, options);
            detail += " " + rule.featureCode;
          } else if (action === "remove") {
            const rule = c.rows.find((r) => r.id === ref);
            must(rule, "Regra indisponível.", 404);
            await tx.communityRule.update({
              where: { id: rule.id },
              data: { removedAt: new Date() },
            });
            detail += " " + rule.featureCode;
          } else if (action === "balance") {
            const amount = Number(body.amount);
            must(
              c.has("ECON_ADMIN") &&
                c.has("WALLET") &&
                snow.test(String(body.member)) &&
                Number.isSafeInteger(amount) &&
                amount !== 0 &&
                Math.abs(amount) <= 100000 &&
                typeof body.reason === "string" &&
                body.reason.trim() &&
                body.reason.length <= 150,
              "Confira o ajuste e a autorização.",
              403,
            );
            must(
              (await total(tx, id, body.member, "COIN")) + amount >= 0,
              "Saldo insuficiente.",
            );
            await record(
              tx,
              id,
              body.member,
              "COIN",
              amount,
              body.reason,
              actor,
            );
            detail += " " + amount + " • " + body.member;
          } else if (action === "backup" || action === "model") {
            const name =
              action === "backup"
                ? new Date().toISOString()
                : String(body.name ?? "").trim();
            must(name && name.length <= 65, "Informe um nome.");
            await snapshot(
              tx,
              id,
              action === "backup" ? "BACKUP" : "MODEL",
              name,
              c,
            );
          } else if (action === "restore") {
            must(body.confirm === true, "Confirme a restauração.");
            await restore(tx, id, ref, options, c);
          } else if (action === "forget") {
            must(c.has("TEMPLATE"), "Sem permissão.", 403);
            await tx.communitySet.deleteMany({
              where: { guildId: id, id: ref, kind: "MODEL" },
            });
          } else throw new HttpError(400, "Ação inválida.");
          await tx.auditEvent.create({
            data: {
              guildId: id,
              userId: user.id,
              action: "COMMUNITY_CHANGED",
              detail: "Configuração da comunidade • " + detail,
            },
          });
          return output ?? { ok: true };
        },
        { isolationLevel: "Serializable", timeout: 30000 },
      );
      res.json(result);
    },
  );
}
