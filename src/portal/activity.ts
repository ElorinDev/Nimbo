import type { Express } from "express";
import type { PrismaClient, User, Prisma } from "../generated/prisma/client.js";
import { activityActions, activityCategories } from "../activity.js";
import { HttpError } from "./auth.js";

export function registerActivityRoutes(
  app: Express,
  database: PrismaClient,
  synchronize?: (user: User) => Promise<unknown>,
) {
  app.get("/api/activity", async (request, response) => {
    const user = response.locals.user as User | undefined;
    if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
    const category =
      typeof request.query.category === "string"
        ? request.query.category
        : "all";
    const query =
      typeof request.query.q === "string" ? request.query.q.trim() : "";
    const page = Number(request.query.page ?? 1),
      days = Number(request.query.days ?? 0);
    if (
      !Object.hasOwn(activityCategories, category) ||
      query.length > 100 ||
      !Number.isInteger(page) ||
      page < 1 ||
      page > 10000 ||
      ![0, 1, 7, 30].includes(days)
    )
      throw new HttpError(400, "Escolha filtros de atividade válidos.");
    const conditions: Prisma.AuditEventWhereInput[] = [];
    if (user.role !== "ADMIN") {
      await synchronize?.(user);
      const assignments = await database.guildAssignment.findMany({
        where: { userId: user.id },
        select: { guildId: true },
      });
      conditions.push({
        OR: [
          { userId: user.id },
          { guildId: { in: assignments.map((row) => row.guildId) } },
        ],
      });
    }
    if (category !== "all") {
      const actions = Object.entries(activityActions)
        .filter(([, value]) => value.category === category)
        .map(([action]) => action);
      conditions.push(
        category === "system"
          ? {
              OR: [
                { action: { in: actions } },
                { action: { notIn: Object.keys(activityActions) } },
              ],
            }
          : { action: { in: actions } },
      );
    }
    if (days)
      conditions.push({
        createdAt: { gte: new Date(Date.now() - days * 86400000) },
      });
    if (query)
      conditions.push({
        OR: [
          { detail: { contains: query } },
          { user: { name: { contains: query } } },
          { guildId: { contains: query } },
          { guild: { profile: { name: { contains: query } } } },
        ],
      });
    const where = { AND: conditions };
    const [events, total] = await database.$transaction([
      database.auditEvent.findMany({
        where,
        include: {
          user: { select: { id: true, name: true } },
          guild: { select: { profile: { select: { name: true } } } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 25,
        take: 25,
      }),
      database.auditEvent.count({ where }),
    ]);
    response.json({
      page,
      pageSize: 25,
      total,
      events: events.map((event) => ({
        id: event.id,
        action: event.action,
        detail: event.detail,
        author: event.user?.name ?? "Sistema",
        authorId: event.userId,
        guildId: event.guildId,
        guildName: event.guild?.profile?.name ?? null,
        createdAt: event.createdAt.toISOString(),
      })),
    });
  });
}
