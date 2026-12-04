import type { Express, Response, Request } from "express";
import type { Prisma, User } from "../generated/prisma/client.js";
import { HttpError } from "./auth.js";
import type { AdminAccounts } from "./accounts.js";
import { accessFor } from "./authorization.js";
import { adminPermissions } from "../admin-permissions.js";

function admin(response: Response) {
  const user = response.locals.user as User | undefined;
  if (!user || user.role !== "ADMIN")
    throw new HttpError(
      user ? 403 : 401,
      "Entre com uma conta administrativa para continuar.",
    );
  return user;
}
function filters(request: Request, statuses: string[], fallback: string) {
  const page = Number(request.query.page ?? 1);
  const q = request.query.q ?? "",
    status = request.query.status ?? fallback;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10000 ||
    typeof q !== "string" ||
    q.length > 100 ||
    typeof status !== "string" ||
    !statuses.includes(status)
  )
    throw new HttpError(400, "Escolha filtros de equipe válidos.");
  return { page, q: q.trim(), status, pageSize: 12 };
}
const memberSelect = {
  adminRoleId: true,
  adminRole: { select: { name: true, code: true, active: true } },
  id: true,
  name: true,
  email: true,
  active: true,
  createdAt: true,
  auditEvents: {
    where: { action: { in: ["LOGIN", "DISCORD_LOGIN"] } },
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { createdAt: true },
  },
} satisfies Prisma.UserSelect;
function member(row: Prisma.UserGetPayload<{ select: typeof memberSelect }>) {
  const { auditEvents, adminRole, ...identity } = row;
  return {
    ...identity,
    adminRoleName: adminRole?.name ?? "Sem cargo",
    fullAccess: Boolean(
      adminRole?.active && adminRole.code === "ADMINISTRADOR",
    ),
    lastLoginAt: auditEvents[0]?.createdAt ?? null,
  };
}
const requestSelect = {
  id: true,
  name: true,
  email: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  reviewedBy: { select: { name: true } },
} satisfies Prisma.AdminAccessRequestSelect;
function requestData(
  row: Prisma.AdminAccessRequestGetPayload<{ select: typeof requestSelect }>,
) {
  return { ...row, reviewedBy: row.reviewedBy?.name ?? null };
}

export function registerTeamRoutes(app: Express, accounts: AdminAccounts) {
  const database = accounts.database;
  async function summary() {
    const [active, suspended, pending, openInvites] =
      await database.$transaction([
        database.user.count({
          where: { role: "ADMIN", removedAt: null, active: true },
        }),
        database.user.count({
          where: { role: "ADMIN", removedAt: null, active: false },
        }),
        database.adminAccessRequest.count({ where: { status: "PENDING" } }),
        database.adminInvite.count({
          where: {
            usedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            request: { status: "APPROVED" },
          },
        }),
      ]);
    return { active, suspended, pending, openInvites };
  }
  app.get("/api/admin-access/summary", async (_request, response) => {
    admin(response);
    response.json(await summary());
  });
  app.post("/api/admin-access/invites", async (request, response) => {
    const actor = admin(response);
    if (request.body?.confirm !== true)
      throw new HttpError(400, "Confirme a emissão do convite administrativo.");
    response.status(201).json(await accounts.inviteDirect(actor, request.body));
  });
  app.get("/api/admin-access", async (_request, response) => {
    const actor = admin(response);
    const [counts, admins] = await Promise.all([
      summary(),
      database.user.findMany({
        where: { role: "ADMIN", removedAt: null },
        orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }],
        select: memberSelect,
      }),
    ]);
    response.json({
      currentUserId: actor.id,
      administratorCount: admins.filter(
        (item) =>
          item.active &&
          item.adminRole?.active &&
          item.adminRole.code === "ADMINISTRADOR",
      ).length,
      assignableRoles: (await accessFor(database, actor))?.fullAccess
        ? await database.adminRole.findMany({
            where: { active: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          })
        : [],
      summary: counts,
      admins: admins.map(member),
      mailReady: accounts.mailer.ready,
    });
  });
  app.get("/api/admin-access/requests", async (request, response) => {
    admin(response);
    const { page, pageSize, q, status } = filters(
      request,
      ["pending", "history"],
      "pending",
    );
    const where: Prisma.AdminAccessRequestWhereInput = {
      status: status === "pending" ? "PENDING" : { not: "PENDING" },
      ...(q
        ? { OR: [{ name: { contains: q } }, { email: { contains: q } }] }
        : {}),
    };
    const [items, total] = await database.$transaction([
      database.adminAccessRequest.findMany({
        where,
        select: requestSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      database.adminAccessRequest.count({ where }),
    ]);
    response.json({ items: items.map(requestData), total, page, pageSize });
  });
  app.get("/api/admin-access/invites", async (request, response) => {
    admin(response);
    const { page, pageSize, q, status } = filters(
      request,
      ["all", "active", "expired", "revoked", "used"],
      "all",
    );
    const now = new Date();
    const states: Record<string, Prisma.AdminInviteWhereInput> = {
      all: {},
      used: { usedAt: { not: null } },
      revoked: {
        usedAt: null,
        OR: [{ revokedAt: { not: null } }, { request: { status: "DECLINED" } }],
      },
      active: {
        usedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
        request: { status: "APPROVED" },
      },
      expired: {
        usedAt: null,
        revokedAt: null,
        expiresAt: { lte: now },
        request: { status: "APPROVED" },
      },
    };
    const where: Prisma.AdminInviteWhereInput = {
      AND: [
        states[status]!,
        ...(q
          ? [
              {
                request: {
                  OR: [{ name: { contains: q } }, { email: { contains: q } }],
                },
              },
            ]
          : []),
      ],
    };
    const [items, total] = await database.$transaction([
      database.adminInvite.findMany({
        where,
        select: {
          adminRoleId: true,
          adminRole: { select: { name: true } },
          issuedAt: true,
          expiresAt: true,
          usedAt: true,
          revokedAt: true,
          request: { select: requestSelect },
        },
        orderBy: [{ expiresAt: "desc" }, { requestId: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      database.adminInvite.count({ where }),
    ]);
    response.json({
      items: items.map(({ request: row, adminRole, ...invite }) => ({
        ...requestData(row),
        adminRoleName: adminRole?.name ?? "Sem cargo",
        ...invite,
        inviteStatus: invite.usedAt
          ? "used"
          : invite.revokedAt || row.status === "DECLINED"
            ? "revoked"
            : invite.expiresAt <= now
              ? "expired"
              : "active",
      })),
      total,
      page,
      pageSize,
    });
  });
  app.get("/api/admin-access/accounts/:id", async (request, response) => {
    const actor = admin(response);
    const target = await database.user.findFirst({
      where: { id: String(request.params.id), role: "ADMIN", removedAt: null },
      select: memberSelect,
    });
    if (!target)
      throw new HttpError(404, "Conta administrativa não encontrada.");
    const reader = await accessFor(database, actor);
    const events = !reader?.permissions.includes("ACTIVITY_VIEW")
      ? []
      : await database.auditEvent.findMany({
          where: { userId: target.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 10,
          select: {
            id: true,
            action: true,
            detail: true,
            createdAt: true,
            guildId: true,
            guild: { select: { profile: { select: { name: true } } } },
          },
        });
    const access = await accessFor(database, {
      role: "ADMIN",
      adminRoleId: target.adminRoleId,
    });
    response.json({
      ...member(target),
      permissions: adminPermissions
        .filter((item) => access?.permissions.includes(item.code))
        .map((item) => item.name),
      events: events.map(({ guild, ...event }) => ({
        ...event,
        author: target.name,
        authorId: target.id,
        guildName: guild?.profile?.name ?? null,
      })),
    });
  });
  app.patch("/api/admin-access/accounts/:id", async (request, response) => {
    const actor = admin(response);
    if (
      typeof request.body?.active !== "boolean" ||
      request.body.confirm !== true
    )
      throw new HttpError(
        400,
        "Confirme a alteração do acesso administrativo.",
      );
    await accounts.setActive(
      actor.id,
      String(request.params.id),
      request.body.active,
    );
    response.json({ success: true });
  });
  app.post("/api/admin-access/:id/revoke", async (request, response) => {
    const actor = admin(response);
    if (request.body?.confirm !== true)
      throw new HttpError(400, "Confirme a revogação do convite.");
    await accounts.revoke(actor, String(request.params.id));
    response.json({ success: true });
  });
}
