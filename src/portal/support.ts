import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { PrismaClient, Prisma, User } from "../generated/prisma/client.js";
import { can } from "../admin-permissions.js";
import type { AdminPermission } from "../admin-permissions.js";
import { supportCategories, supportStatuses } from "../support.js";
import type { SupportStatusCode, SupportTicketItem } from "../support.js";
import { guildEntitlement } from "../billing/entitlements.js";
import { accessFor } from "./authorization.js";
import { HttpError, text } from "./auth.js";

type Database = PrismaClient | Prisma.TransactionClient;
type TicketChanges = {
  assigneeId?: string | null;
  statusCode?: string;
  resolvedAt?: Date | null;
};
function actor(response: Response): User {
  const user = response.locals.user as User | undefined;
  if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
  return user;
}
async function currentActor(
  database: Database,
  user: User,
  permission?: AdminPermission,
) {
  const current = await database.user.findFirst({
    where: { id: user.id, active: true, removedAt: null },
  });
  if (!current || current.role !== user.role)
    throw new HttpError(401, "Entre novamente para continuar.");
  if (
    current.role === "ADMIN" &&
    !can(await accessFor(database, current), permission ?? "SUPPORT_VIEW")
  )
    throw new HttpError(
      403,
      "Seu cargo não permite realizar esta ação no atendimento.",
    );
  return current;
}
function form(request: Request, allowed: string[]) {
  const body: unknown = request.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !allowed.includes(key))
  )
    throw new HttpError(400, "Confira os campos do atendimento.");
  return body as Record<string, unknown>;
}
function positive(value: unknown, label: string): number {
  const parsed =
    typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  if (
    typeof parsed !== "number" ||
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > 2147483647
  )
    throw new HttpError(400, `${label} inválido.`);
  return parsed;
}
function messageBody(value: unknown) {
  const body = text(value);
  if (!body || body.length > 4000)
    throw new HttpError(400, "Escreva uma mensagem de até 4.000 caracteres.");
  return body;
}
async function ticketFor(database: Database, user: User, id: number) {
  const ticket = await database.supportTicket.findFirst({
    where: { id, ...(user.role === "CLIENT" ? { clientId: user.id } : {}) },
  });
  if (!ticket) throw new HttpError(404, "Chamado não encontrado.");
  return ticket;
}
async function availableAgent(database: Database, id: string) {
  const user = await database.user.findFirst({
    where: { id, role: "ADMIN", active: true, removedAt: null },
  });
  return user && can(await accessFor(database, user), "SUPPORT_REPLY")
    ? user
    : null;
}
async function change(
  database: Database,
  id: number,
  version: unknown,
  data: TicketChanges,
) {
  const changed = await database.supportTicket.updateMany({
    where: { id, version: positive(version, "Versão do chamado") },
    data: { ...data, version: { increment: 1 }, updatedAt: new Date() },
  });
  if (changed.count !== 1)
    throw new HttpError(
      409,
      "O chamado recebeu outra alteração. Atualize a conversa e tente novamente.",
    );
}
function audit(
  database: Database,
  userId: string,
  action: string,
  detail: string,
) {
  // Não copie mensagens, notas ou assuntos para a atividade compartilhada por servidor.
  return database.auditEvent.create({ data: { userId, action, detail } });
}
const ticketSelect = {
  id: true,
  subject: true,
  categoryCode: true,
  statusCode: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  client: {
    select: {
      id: true,
      name: true,
      email: true,
      discordAccount: { select: { username: true } },
    },
  },
  guild: { select: { id: true, profile: { select: { name: true } } } },
  assignee: {
    select: {
      id: true,
      name: true,
      active: true,
      removedAt: true,
      role: true,
      adminRole: {
        select: {
          active: true,
          code: true,
          permissions: { select: { permissionCode: true } },
        },
      },
    },
  },
} satisfies Prisma.SupportTicketSelect;
async function ticketData(
  database: PrismaClient,
  row: Prisma.SupportTicketGetPayload<{ select: typeof ticketSelect }>,
): Promise<SupportTicketItem> {
  const { client, assignee, guild, ...ticket } = row;
  const entitlement = guild ? await guildEntitlement(database, guild.id) : null;
  return {
    ...ticket,
    categoryCode: ticket.categoryCode as SupportTicketItem["categoryCode"],
    statusCode: ticket.statusCode as SupportStatusCode,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
    client: {
      id: client.id,
      name: client.name,
      email: client.email,
      discordUsername: client.discordAccount?.username ?? null,
    },
    guild:
      guild && entitlement
        ? {
            id: guild.id,
            name: guild.profile?.name ?? guild.id,
            planName: entitlement.planName,
            premium: entitlement.premium,
            priority: entitlement.limits.PRIORITY ?? 1,
          }
        : null,
    assignee: assignee
      ? {
          id: assignee.id,
          name: assignee.name,
          available: Boolean(
            assignee.active &&
              !assignee.removedAt &&
              assignee.role === "ADMIN" &&
              assignee.adminRole?.active &&
              (assignee.adminRole.code === "ADMINISTRADOR" ||
                assignee.adminRole.permissions.some(
                  (p) => p.permissionCode === "SUPPORT_REPLY",
                )),
          ),
        }
      : null,
  };
}
async function messages(
  database: PrismaClient,
  user: User,
  id: number,
  before?: number,
) {
  const rows = await database.supportMessage.findMany({
    where: {
      ticketId: id,
      ...(user.role === "CLIENT" ? { kind: "PUBLIC" } : {}),
      ...(before ? { id: { lt: before } } : {}),
    },
    orderBy: { id: "desc" },
    take: 31,
    select: {
      id: true,
      kind: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true, role: true } },
    },
  });
  const page = rows.slice(0, 30).reverse();
  return {
    messages: page.map(({ author, createdAt, ...message }) => ({
      ...message,
      createdAt: createdAt.toISOString(),
      author: {
        id: author.id,
        name: author.name,
        staff: author.role === "ADMIN",
      },
    })),
    nextBefore: rows.length > 30 ? page[0]!.id : null,
  };
}
async function canWork(
  database: Database,
  user: User,
  ticket: { assigneeId: string | null },
) {
  const access = await accessFor(database, user);
  if (can(access, "SUPPORT_ASSIGN")) return;
  if (!can(access, "SUPPORT_REPLY") || ticket.assigneeId !== user.id)
    throw new HttpError(
      403,
      "Assuma o chamado para atendê-lo. Chamados de outro responsável precisam ser redistribuídos pela Gerência.",
    );
}
export function registerSupportRoutes(
  app: Express,
  database: PrismaClient,
  authorizeGuild: (user: User, guildId: string) => Promise<void>,
) {
  app.get("/api/support", async (request, response) => {
    const user = await currentActor(database, actor(response));
    const page = positive(request.query.page ?? "1", "Número da página"),
      pageSize = 12;
    if (page > 100000) throw new HttpError(400, "Número da página inválido.");
    const q = text(request.query.q),
      status = text(request.query.status),
      category = text(request.query.category),
      assignee = text(request.query.assignee);
    if (
      q.length > 100 ||
      (status && !Object.hasOwn(supportStatuses, status)) ||
      (category && !Object.hasOwn(supportCategories, category)) ||
      assignee.length > 80
    )
      throw new HttpError(400, "Confira os filtros do atendimento.");
    const scope: Prisma.SupportTicketWhereInput =
      user.role === "CLIENT" ? { clientId: user.id } : {};
    const number = /^#?\d+$/u.test(q) ? Number(q.replace("#", "")) : null;
    const where: Prisma.SupportTicketWhereInput = {
      ...scope,
      ...(status ? { statusCode: status } : {}),
      ...(category ? { categoryCode: category } : {}),
      ...(user.role === "ADMIN" && assignee
        ? {
            assigneeId:
              assignee === "unassigned"
                ? null
                : assignee === "mine"
                  ? user.id
                  : assignee,
          }
        : {}),
      ...(q
        ? {
            OR: [
              { subject: { contains: q } },
              { guild: { profile: { name: { contains: q } } } },
              ...(number && Number.isSafeInteger(number)
                ? [{ id: number }]
                : []),
              ...(user.role === "ADMIN"
                ? [
                    { client: { name: { contains: q } } },
                    { client: { email: { contains: q } } },
                  ]
                : []),
            ],
          }
        : {}),
    };
    const [rows, total, groups, unassigned, agents] = await Promise.all([
      database.supportTicket.findMany({
        where,
        select: ticketSelect,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      database.supportTicket.count({ where }),
      database.supportTicket.groupBy({
        by: ["statusCode"],
        where: scope,
        _count: true,
      }),
      database.supportTicket.count({
        where: { ...scope, assigneeId: null, statusCode: { not: "RESOLVED" } },
      }),
      user.role === "ADMIN"
        ? database.user.findMany({
            where: {
              role: "ADMIN",
              active: true,
              removedAt: null,
              adminRole: {
                active: true,
                OR: [
                  { code: "ADMINISTRADOR" },
                  {
                    permissions: { some: { permissionCode: "SUPPORT_REPLY" } },
                  },
                ],
              },
            },
            select: {
              id: true,
              name: true,
              adminRole: { select: { name: true } },
            },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
    ]);
    const summary = {
      OPEN: 0,
      IN_PROGRESS: 0,
      WAITING_CUSTOMER: 0,
      RESOLVED: 0,
      unassigned,
    };
    for (const group of groups)
      if (Object.hasOwn(supportStatuses, group.statusCode))
        summary[group.statusCode as SupportStatusCode] = group._count;
    response.json({
      tickets: await Promise.all(rows.map((row) => ticketData(database, row))),
      total,
      page,
      pageSize,
      summary,
      agents: agents.map(({ adminRole, ...agent }) => ({
        ...agent,
        roleName: adminRole?.name ?? "Sem cargo",
      })),
    });
  });
  app.get("/api/support/:id", async (request, response) => {
    const user = await currentActor(database, actor(response)),
      id = positive(request.params.id, "Número do chamado");
    await ticketFor(database, user, id);
    const row = await database.supportTicket.findUniqueOrThrow({
      where: { id },
      select: ticketSelect,
    });
    response.json({
      ticket: await ticketData(database, row),
      ...(await messages(database, user, id)),
    });
  });
  app.get("/api/support/:id/messages", async (request, response) => {
    const user = await currentActor(database, actor(response)),
      id = positive(request.params.id, "Número do chamado");
    await ticketFor(database, user, id);
    response.json(
      await messages(
        database,
        user,
        id,
        request.query.before === undefined
          ? undefined
          : positive(request.query.before, "Cursor da conversa"),
      ),
    );
  });
  const createLimit = rateLimit({
    windowMs: 10 * 60000,
    limit: 10,
    legacyHeaders: false,
    keyGenerator: (_request, response) => actor(response).id,
    message: {
      error:
        "Você abriu vários chamados recentemente. Aguarde alguns minutos para abrir outro.",
    },
  });
  app.post(
    "/api/support",
    (request, response, next) => {
      if (actor(response).role !== "CLIENT")
        throw new HttpError(
          403,
          "A abertura de chamados é feita pela área do cliente.",
        );
      next();
    },
    createLimit,
    async (request, response) => {
      const user = await currentActor(database, actor(response));
      const body = form(request, [
          "subject",
          "categoryCode",
          "guildId",
          "message",
        ]),
        subject = text(body.subject),
        categoryCode = text(body.categoryCode),
        message = messageBody(body.message);
      if (
        subject.length < 5 ||
        subject.length > 120 ||
        !Object.hasOwn(supportCategories, categoryCode)
      )
        throw new HttpError(
          400,
          "Informe um assunto de 5 a 120 caracteres e selecione a categoria.",
        );
      const guildId =
        body.guildId === undefined ||
        body.guildId === null ||
        body.guildId === ""
          ? null
          : text(body.guildId);
      if (guildId !== null) {
        if (!/^\d{17,20}$/u.test(guildId))
          throw new HttpError(400, "Selecione um servidor válido.");
        await authorizeGuild(user, guildId);
      }
      const result = await database.$transaction(
        async (tx) => {
          const fresh = await currentActor(tx, user);
          if (
            guildId &&
            !(await tx.guildAssignment.findUnique({
              where: { guildId_userId: { guildId, userId: fresh.id } },
            }))
          )
            throw new HttpError(
              403,
              "Este servidor não está disponível para sua conta.",
            );
          const ticket = await tx.supportTicket.create({
            data: {
              clientId: fresh.id,
              subject,
              categoryCode,
              guildId,
              messages: { create: { authorId: fresh.id, body: message } },
            },
          });
          await audit(
            tx,
            fresh.id,
            "SUPPORT_CREATED",
            `Chamado #${ticket.id} aberto pelo cliente.`,
          );
          return { id: ticket.id };
        },
        { isolationLevel: "Serializable" },
      );
      response.status(201).json(result);
    },
  );
  app.post("/api/support/:id/claim", async (request, response) => {
    const body = form(request, ["version"]),
      id = positive(request.params.id, "Número do chamado"),
      user = actor(response);
    if (user.role !== "ADMIN")
      throw new HttpError(403, "Somente a equipe pode assumir um atendimento.");
    await database.$transaction(
      async (tx) => {
        const current = await currentActor(tx, user, "SUPPORT_REPLY"),
          ticket = await ticketFor(tx, current, id);
        if (ticket.statusCode === "RESOLVED")
          throw new HttpError(409, "Reabra o chamado antes de assumi-lo.");
        if (ticket.assigneeId && ticket.assigneeId !== current.id)
          throw new HttpError(
            409,
            "Este chamado já possui um responsável. Solicite a redistribuição à Gerência.",
          );
        await change(tx, id, body.version, {
          assigneeId: current.id,
          ...(ticket.statusCode === "OPEN"
            ? { statusCode: "IN_PROGRESS" }
            : {}),
        });
        await audit(
          tx,
          current.id,
          "SUPPORT_ASSIGNED",
          `Chamado #${id} assumido pelo atendente.`,
        );
      },
      { isolationLevel: "Serializable" },
    );
    response.json({ success: true });
  });
  for (const kind of ["PUBLIC", "INTERNAL"] as const) {
    app.post(
      `/api/support/:id/${kind === "PUBLIC" ? "messages" : "notes"}`,
      async (request, response) => {
        const body = form(request, ["body", "version"]),
          content = messageBody(body.body),
          id = positive(request.params.id, "Número do chamado"),
          user = actor(response);
        if (kind === "INTERNAL" && user.role !== "ADMIN")
          throw new HttpError(
            403,
            "Anotações internas são exclusivas da equipe.",
          );
        await database.$transaction(
          async (tx) => {
            const current = await currentActor(tx, user, "SUPPORT_REPLY"),
              ticket = await ticketFor(tx, current, id);
            if (current.role === "ADMIN") await canWork(tx, current, ticket);
            if (kind === "PUBLIC" && ticket.statusCode === "RESOLVED")
              throw new HttpError(
                409,
                "Reabra o chamado para continuar a conversa.",
              );
            const nextStatus =
              kind === "INTERNAL"
                ? ticket.statusCode
                : current.role === "ADMIN"
                  ? "WAITING_CUSTOMER"
                  : ticket.assigneeId
                    ? "IN_PROGRESS"
                    : "OPEN";
            const assignOnReply =
              kind === "PUBLIC" &&
              current.role === "ADMIN" &&
              !ticket.assigneeId;
            await change(tx, id, body.version, {
              statusCode: nextStatus,
              ...(assignOnReply ? { assigneeId: current.id } : {}),
            });
            if (assignOnReply)
              await audit(
                tx,
                current.id,
                "SUPPORT_ASSIGNED",
                `Chamado #${id} assumido ao responder.`,
              );
            await tx.supportMessage.create({
              data: { ticketId: id, authorId: current.id, kind, body: content },
            });
            await audit(
              tx,
              current.id,
              kind === "INTERNAL" ? "SUPPORT_NOTE_ADDED" : "SUPPORT_REPLIED",
              `Chamado #${id}: ${kind === "INTERNAL" ? "anotação interna registrada" : "mensagem enviada"}.`,
            );
          },
          { isolationLevel: "Serializable" },
        );
        response.status(201).json({ success: true });
      },
    );
  }
  app.patch("/api/support/:id", async (request, response) => {
    const body = form(request, ["version", "statusCode", "assigneeId"]),
      id = positive(request.params.id, "Número do chamado"),
      user = actor(response);
    if (
      !Object.hasOwn(body, "statusCode") &&
      !Object.hasOwn(body, "assigneeId")
    )
      throw new HttpError(400, "Escolha uma situação ou um responsável.");
    if (
      Object.hasOwn(body, "statusCode") &&
      (typeof body.statusCode !== "string" ||
        !Object.hasOwn(supportStatuses, body.statusCode))
    )
      throw new HttpError(400, "Selecione uma situação válida.");
    await database.$transaction(
      async (tx) => {
        const current = await currentActor(tx, user),
          ticket = await ticketFor(tx, current, id),
          changes: TicketChanges = {};
        const access = await accessFor(tx, current);
        if (current.role === "CLIENT") {
          if (
            Object.hasOwn(body, "assigneeId") ||
            !["OPEN", "RESOLVED"].includes(String(body.statusCode))
          )
            throw new HttpError(
              403,
              "Você pode resolver ou reabrir o seu chamado.",
            );
        } else {
          await canWork(tx, current, ticket);
          if (
            Object.hasOwn(body, "assigneeId") &&
            !can(access, "SUPPORT_ASSIGN")
          )
            throw new HttpError(
              403,
              "Seu cargo não permite redistribuir chamados.",
            );
        }
        if (Object.hasOwn(body, "assigneeId")) {
          if (
            body.assigneeId !== null &&
            (typeof body.assigneeId !== "string" ||
              !(await availableAgent(tx, body.assigneeId)))
          )
            throw new HttpError(
              400,
              "Selecione um atendente ativo com permissão para responder.",
            );
          changes.assigneeId = body.assigneeId as string | null;
          if (
            ticket.statusCode === "OPEN" &&
            body.assigneeId &&
            !Object.hasOwn(body, "statusCode")
          )
            changes.statusCode = "IN_PROGRESS";
        }
        if (typeof body.statusCode === "string") {
          changes.statusCode = body.statusCode;
          changes.resolvedAt =
            body.statusCode === "RESOLVED"
              ? (ticket.resolvedAt ?? new Date())
              : null;
        }
        await change(tx, id, body.version, changes);
        if (Object.hasOwn(body, "assigneeId"))
          await audit(
            tx,
            current.id,
            "SUPPORT_ASSIGNED",
            `Chamado #${id}: responsável atualizado.`,
          );
        if (
          typeof changes.statusCode === "string" &&
          changes.statusCode !== ticket.statusCode
        )
          await audit(
            tx,
            current.id,
            "SUPPORT_STATUS_CHANGED",
            `Chamado #${id}: ${supportStatuses[ticket.statusCode as SupportStatusCode]} → ${supportStatuses[changes.statusCode as SupportStatusCode]}.`,
          );
      },
      { isolationLevel: "Serializable" },
    );
    response.json({ success: true });
  });
}
