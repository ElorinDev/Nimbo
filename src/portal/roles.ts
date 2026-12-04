import type { Express } from "express";
import type { PrismaClient, User } from "../generated/prisma/client.js";
import {
  adminPermissions,
  permissionDependencies,
} from "../admin-permissions.js";
import type { AdminPermission } from "../admin-permissions.js";
import { HttpError, text } from "./auth.js";
import { requireAdministrator } from "./authorization.js";

function roleData(body: Record<string, unknown>) {
  const name = text(body.name),
    description = text(body.description);
  if (name.length < 2 || name.length > 40 || description.length > 200)
    throw new HttpError(
      400,
      "Informe um nome de 2 a 40 caracteres e descrição de até 200 caracteres.",
    );
  if (
    name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase() ===
    "administrador"
  )
    throw new HttpError(
      409,
      "O nome Administrador é reservado ao cargo protegido.",
    );
  if (
    !Array.isArray(body.permissions) ||
    body.permissions.length > adminPermissions.length ||
    body.permissions.some(
      (code) =>
        typeof code !== "string" ||
        !adminPermissions.some(
          (item) => item.code === code && !("administratorOnly" in item),
        ),
    )
  )
    throw new HttpError(
      400,
      "Selecione permissões válidas. Gerenciar a equipe, os cargos e instalar atualizações é exclusivo do Administrador.",
    );
  const permissions = new Set(body.permissions as AdminPermission[]);
  for (const code of permissions) {
    const dependency = permissionDependencies[code];
    if (dependency) permissions.add(dependency);
  }
  return { name, description, permissions: [...permissions] };
}
export class AdminRoles {
  constructor(readonly database: PrismaClient) {}
  async save(actorId: string, body: Record<string, unknown>, id?: string) {
    const input = roleData(body);
    return this.database.$transaction(
      async (tx) => {
        await requireAdministrator(tx, actorId);
        const previous = id
          ? await tx.adminRole.findFirst({ where: { id, active: true } })
          : null;
        if (id && !previous) throw new HttpError(404, "Cargo não encontrado.");
        if (previous?.code === "ADMINISTRADOR")
          throw new HttpError(
            409,
            "Administrador é um cargo protegido com acesso completo.",
          );
        const duplicate = await tx.adminRole.findUnique({
          where: { name: input.name },
          select: { id: true },
        });
        if (duplicate && duplicate.id !== previous?.id)
          throw new HttpError(409, "Já existe um cargo com este nome.");
        const { permissions, ...identity } = input;
        const role = previous
          ? await tx.adminRole.update({
              where: { id: previous.id },
              data: identity,
            })
          : await tx.adminRole.create({ data: identity });
        await tx.adminRolePermission.deleteMany({ where: { roleId: role.id } });
        if (permissions.length)
          await tx.adminRolePermission.createMany({
            data: permissions.map((permissionCode) => ({
              roleId: role.id,
              permissionCode,
            })),
          });
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            action: previous ? "ADMIN_ROLE_UPDATED" : "ADMIN_ROLE_CREATED",
            detail: `Cargo ${role.name} ${previous ? "atualizado" : "criado"}. Permissões: ${
              adminPermissions
                .filter((item) => permissions.includes(item.code))
                .map((item) => item.name)
                .join(", ") || "nenhuma"
            }.`,
          },
        });
        return { id: role.id };
      },
      { isolationLevel: "Serializable" },
    );
  }
  async remove(actorId: string, id: string) {
    await this.database.$transaction(
      async (tx) => {
        await requireAdministrator(tx, actorId);
        const role = await tx.adminRole.findFirst({
          where: { id, active: true },
        });
        if (!role) throw new HttpError(404, "Cargo não encontrado.");
        if (role.code === "ADMINISTRADOR")
          throw new HttpError(
            409,
            "O cargo Administrador não pode ser excluído.",
          );
        const members = await tx.user.count({
          where: { adminRoleId: id, role: "ADMIN", removedAt: null },
        });
        const invites = await tx.adminInvite.count({
          where: {
            adminRoleId: id,
            usedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            request: { status: "APPROVED" },
          },
        });
        if (members || invites)
          throw new HttpError(
            409,
            "Reatribua os membros e renove ou revogue os convites válidos antes de excluir este cargo.",
          );
        await tx.adminRole.update({ where: { id }, data: { active: false } });
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            action: "ADMIN_ROLE_REMOVED",
            detail: `Cargo ${role.name} excluído. Registros históricos preservados.`,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }
  async assign(actorId: string, userId: string, adminRoleId: string) {
    await this.database.$transaction(
      async (tx) => {
        await requireAdministrator(tx, actorId);
        if (actorId === userId)
          throw new HttpError(
            409,
            "Peça a outro Administrador para alterar seu cargo.",
          );
        const target = await tx.user.findFirst({
          where: { id: userId, role: "ADMIN", removedAt: null },
          include: { adminRole: true },
        });
        const role = await tx.adminRole.findFirst({
          where: { id: adminRoleId, active: true },
        });
        if (!target || !role)
          throw new HttpError(404, "Membro ou cargo não encontrado.");
        if (target.adminRoleId === role.id) return;
        if (
          target.active &&
          target.adminRole?.code === "ADMINISTRADOR" &&
          role.code !== "ADMINISTRADOR" &&
          (await tx.user.count({
            where: {
              role: "ADMIN",
              active: true,
              removedAt: null,
              adminRole: { code: "ADMINISTRADOR", active: true },
            },
          })) <= 1
        )
          throw new HttpError(
            409,
            "É necessário manter pelo menos um Administrador ativo.",
          );
        await tx.user.update({ where: { id: userId }, data: { adminRoleId } });
        await tx.webSession.deleteMany({ where: { userId } });
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            action: "ADMIN_MEMBER_ROLE_UPDATED",
            detail: `Cargo de ${target.name} alterado de ${target.adminRole?.name ?? "Sem cargo"} para ${role.name}. Sessões encerradas.`,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }
}
export function registerRoleRoutes(app: Express, database: PrismaClient) {
  const roles = new AdminRoles(database);
  const actor = (response: import("express").Response) => {
    const user = response.locals.user as User | undefined;
    if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
    if (user.role !== "ADMIN")
      throw new HttpError(403, "Esta ação exige o cargo Administrador.");
    return user;
  };
  app.get("/api/admin-roles", async (_request, response) => {
    await requireAdministrator(database, actor(response).id);
    const items = await database.adminRole.findMany({
      where: { active: true },
      include: {
        permissions: true,
        _count: {
          select: { users: { where: { role: "ADMIN", removedAt: null } } },
        },
      },
      orderBy: [{ code: "asc" }, { name: "asc" }],
    });
    response.json({
      roles: items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        protected: item.code === "ADMINISTRADOR",
        permissions:
          item.code === "ADMINISTRADOR"
            ? adminPermissions.map((p) => p.code)
            : item.permissions.map((p) => p.permissionCode),
        members: item._count.users,
      })),
      catalog: adminPermissions,
    });
  });
  app.post("/api/admin-roles", async (request, response) =>
    response
      .status(201)
      .json(await roles.save(actor(response).id, request.body ?? {})),
  );
  app.patch("/api/admin-roles/:id", async (request, response) =>
    response.json(
      await roles.save(
        actor(response).id,
        request.body ?? {},
        String(request.params.id),
      ),
    ),
  );
  app.delete("/api/admin-roles/:id", async (request, response) => {
    if (request.body?.confirm !== true)
      throw new HttpError(400, "Confirme a exclusão do cargo.");
    await roles.remove(actor(response).id, String(request.params.id));
    response.json({ success: true });
  });
  app.put("/api/admin-access/accounts/:id/role", async (request, response) => {
    if (
      request.body?.confirm !== true ||
      typeof request.body.adminRoleId !== "string"
    )
      throw new HttpError(400, "Selecione o cargo e confirme a alteração.");
    await roles.assign(
      actor(response).id,
      String(request.params.id),
      request.body.adminRoleId,
    );
    response.json({ success: true });
  });
}
