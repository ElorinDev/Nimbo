import { randomBytes } from "node:crypto";
import type { PrismaClient, User } from "../generated/prisma/client.js";
import {
  hashPassword,
  HttpError,
  text,
  tokenHash,
  validateIdentity,
  validatePassword,
} from "./auth.js";
import type { PortalMailer } from "./mail.js";
import { requireAdministrator } from "./authorization.js";

export class AdminAccounts {
  private pendingMail = new Set<Promise<void>>();
  constructor(
    readonly database: PrismaClient,
    readonly origin: string,
    readonly mailer: PortalMailer,
  ) {}
  async request(body: Record<string, unknown>) {
    const identity = validateIdentity(body);
    // A resposta pública é a mesma para contas existentes e novas solicitações.
    if (
      !(await this.database.user.findUnique({
        where: { email: identity.email },
      }))
    )
      await this.database.adminAccessRequest.upsert({
        where: { email: identity.email },
        create: identity,
        update: {},
      });
  }
  async invite(admin: User, requestId: string, adminRoleId?: string) {
    return this.issueInvite(admin, { requestId }, adminRoleId);
  }
  async inviteDirect(admin: User, body: Record<string, unknown>) {
    return this.issueInvite(
      admin,
      { identity: validateIdentity(body) },
      typeof body.adminRoleId === "string" ? body.adminRoleId : undefined,
    );
  }
  private async issueInvite(
    admin: User,
    target:
      | { requestId: string }
      | { identity: ReturnType<typeof validateIdentity> },
    requestedRoleId?: string,
  ) {
    const token = randomBytes(32).toString("hex"),
      expiresAt = new Date(Date.now() + 48 * 3600000);
    const request = await this.database.$transaction(async (tx) => {
      await this.requireActiveAdmin(tx, admin.id);
      let requestId: string;
      if ("requestId" in target) requestId = target.requestId;
      else {
        const existingUser = await tx.user.findUnique({
          where: { email: target.identity.email },
          select: { id: true },
        });
        if (existingUser)
          throw new HttpError(
            409,
            "Este email já possui uma conta no portal. O convite é destinado ao cadastro de uma nova conta administrativa.",
          );
        const previous = await tx.adminAccessRequest.findUnique({
          where: { email: target.identity.email },
          select: { status: true },
        });
        if (previous && ["APPROVED", "REGISTERED"].includes(previous.status))
          throw new HttpError(
            409,
            "Já existe um convite ou cadastro aprovado para este email. Consulte a aba Convites para renovar ou revogar o convite existente.",
          );
        requestId = (
          await tx.adminAccessRequest.upsert({
            where: { email: target.identity.email },
            create: target.identity,
            update: { name: target.identity.name },
            select: { id: true },
          })
        ).id;
      }
      const row = await tx.adminAccessRequest.findUnique({
        where: { id: requestId },
      });
      if (!row || row.status === "REGISTERED")
        throw new HttpError(404, "Solicitação não disponível.");
      if (await tx.user.findUnique({ where: { email: row.email } }))
        throw new HttpError(409, "Este email já possui uma conta no portal.");
      const previousInvite = await tx.adminInvite.findUnique({
        where: { requestId: row.id },
        select: { adminRoleId: true },
      });
      const adminRoleId =
        requestedRoleId ?? previousInvite?.adminRoleId ?? "suporte";
      const assignedRole = await tx.adminRole.findFirst({
        where: { id: adminRoleId, active: true },
      });
      if (!assignedRole)
        throw new HttpError(400, "Selecione um cargo ativo para o convite.");
      await tx.adminAccessRequest.update({
        where: { id: row.id },
        data: {
          status: "APPROVED",
          reviewedById: admin.id,
          reviewedAt: new Date(),
        },
      });
      await tx.adminInvite.upsert({
        where: { requestId: row.id },
        create: {
          tokenHash: tokenHash(token),
          requestId: row.id,
          expiresAt,
          issuedAt: new Date(),
          adminRoleId,
        },
        update: {
          tokenHash: tokenHash(token),
          expiresAt,
          issuedAt: new Date(),
          usedAt: null,
          revokedAt: null,
          adminRoleId,
        },
      });
      await tx.auditEvent.create({
        data: {
          userId: admin.id,
          action: "ADMIN_INVITED",
          detail: `Convite administrativo emitido para ${row.name} (${row.email}), cargo ${assignedRole.name}.`,
        },
      });
      return { ...row, adminRoleId, adminRoleName: assignedRole.name };
    });
    const url = `${this.origin}/administracao#cadastro?token=${token}`;
    let emailSent = false;
    if (this.mailer.ready) {
      try {
        await this.mailer.send(
          request.email,
          "Seu convite para administrar o Nimbo",
          `Olá, ${request.name}.\n\nVocê foi convidado para administrar o Nimbo. Crie sua senha pelo link abaixo, válido por 48 horas.\n\n${url}\n\nSe você não reconhecer este convite, ignore esta mensagem.`,
        );
        emailSent = true;
      } catch {
        console.error(
          "[Nimbo] Não foi possível enviar um convite administrativo por email.",
        );
      }
    }
    return {
      requestId: request.id,
      name: request.name,
      email: request.email,
      adminRoleId: request.adminRoleId,
      adminRoleName: request.adminRoleName,
      url,
      emailSent,
      expiresAt: expiresAt.toISOString(),
    };
  }
  async preview(token: string) {
    if (!/^[a-f0-9]{64}$/u.test(token))
      throw new HttpError(400, "Convite inválido ou expirado.");
    const invite = await this.database.adminInvite.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { request: true, adminRole: true },
    });
    if (
      !invite ||
      !invite.adminRole?.active ||
      invite.usedAt ||
      invite.revokedAt ||
      invite.expiresAt <= new Date() ||
      invite.request.status !== "APPROVED"
    )
      throw new HttpError(400, "Convite inválido ou expirado.");
    return invite;
  }
  async register(body: Record<string, unknown>) {
    const token = text(body.token),
      invite = await this.preview(token);
    const identity = validateIdentity({
      name: body.name,
      email: invite.request.email,
    });
    const passwordHash = await hashPassword(validatePassword(body.password));
    await this.database.$transaction(async (tx) => {
      if (
        !invite.adminRoleId ||
        !(await tx.adminRole.findFirst({
          where: { id: invite.adminRoleId, active: true },
        }))
      )
        throw new HttpError(400, "O cargo deste convite não está disponível.");
      const claimed = await tx.adminInvite.updateMany({
        where: {
          tokenHash: tokenHash(token),
          expiresAt: { gt: new Date() },
          usedAt: null,
          revokedAt: null,
          request: { status: "APPROVED" },
        },
        data: { usedAt: new Date() },
      });
      if (!claimed.count)
        throw new HttpError(400, "Convite inválido ou já utilizado.");
      const user = await tx.user.create({
        data: {
          ...identity,
          role: "ADMIN",
          adminRoleId: invite.adminRoleId,
          credential: { create: { passwordHash } },
        },
      });
      await tx.adminAccessRequest.update({
        where: { id: invite.requestId },
        data: { status: "REGISTERED" },
      });
      await tx.auditEvent.create({
        data: {
          userId: user.id,
          action: "ADMIN_REGISTERED",
          detail: "Conta administrativa criada por convite aprovado.",
        },
      });
    });
  }
  async reject(admin: User, id: string) {
    await this.database.$transaction(async (tx) => {
      await this.requireActiveAdmin(tx, admin.id);
      const row = await tx.adminAccessRequest.findUnique({ where: { id } });
      if (!row || row.status === "REGISTERED")
        throw new HttpError(404, "Solicitação não disponível.");
      await tx.adminInvite.updateMany({
        where: { requestId: id, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.adminAccessRequest.update({
        where: { id },
        data: {
          status: "DECLINED",
          reviewedById: admin.id,
          reviewedAt: new Date(),
        },
      });
      await tx.auditEvent.create({
        data: {
          userId: admin.id,
          action: "ADMIN_REQUEST_DECLINED",
          detail: "Solicitação de acesso administrativo recusada.",
        },
      });
    });
  }
  async revoke(admin: User, requestId: string) {
    await this.database.$transaction(async (tx) => {
      await this.requireActiveAdmin(tx, admin.id);
      const request = await tx.adminAccessRequest.findUnique({
        where: { id: requestId },
        select: { name: true, email: true },
      });
      const changed = await tx.adminInvite.updateMany({
        where: {
          requestId,
          usedAt: null,
          revokedAt: null,
          request: { status: "APPROVED" },
        },
        data: { revokedAt: new Date() },
      });
      if (!changed.count)
        throw new HttpError(
          409,
          "Este convite não pode mais ser revogado. Atualize a lista.",
        );
      await tx.auditEvent.create({
        data: {
          userId: admin.id,
          action: "ADMIN_INVITE_REVOKED",
          detail: `Convite administrativo revogado para ${request ? `${request.name} (${request.email})` : requestId}.`,
        },
      });
    });
  }
  async resetLink(email: string) {
    const user = await this.database.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { credential: true },
    });
    if (!user?.active || user.role !== "ADMIN" || !user.credential) return null;
    const token = randomBytes(32).toString("hex");
    await this.database.passwordReset.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        tokenHash: tokenHash(token),
        expiresAt: new Date(Date.now() + 30 * 60000),
      },
      update: {
        tokenHash: tokenHash(token),
        expiresAt: new Date(Date.now() + 30 * 60000),
      },
    });
    return {
      email: user.email!,
      url: `${this.origin}/administracao#recuperar?token=${token}`,
    };
  }
  async forgot(email: string) {
    if (!this.mailer.ready)
      throw new HttpError(
        503,
        "A recuperação por email ainda não está disponível. Fale com o responsável pelo Nimbo.",
      );
    const current = await this.database.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { passwordReset: true },
    });
    if (
      current?.passwordReset &&
      current.passwordReset.expiresAt.getTime() > Date.now() + 29 * 60000
    )
      return;
    const link = await this.resetLink(email);
    if (link) {
      const delivery = this.mailer
        .send(
          link.email,
          "Recuperação de acesso ao Nimbo",
          `Recebemos uma solicitação para redefinir sua senha administrativa.\n\nUse este link em até 30 minutos. Ele funciona uma única vez.\n\n${link.url}\n\nSe você não fez esta solicitação, ignore este email. Sua senha permanece a mesma.`,
        )
        .catch(() => {
          console.error(
            "[Nimbo] Não foi possível enviar um email de recuperação.",
          );
        })
        .finally(() => this.pendingMail.delete(delivery));
      this.pendingMail.add(delivery);
    }
  }
  async reset(token: string, password: unknown) {
    if (!/^[a-f0-9]{64}$/u.test(token))
      throw new HttpError(400, "Link de recuperação inválido ou expirado.");
    const passwordHash = await hashPassword(validatePassword(password));
    await this.database.$transaction(async (tx) => {
      const reset = await tx.passwordReset.findUnique({
        where: { tokenHash: tokenHash(token) },
        include: { user: true },
      });
      if (
        !reset ||
        reset.expiresAt <= new Date() ||
        !reset.user.active ||
        reset.user.role !== "ADMIN"
      )
        throw new HttpError(400, "Link de recuperação inválido ou expirado.");
      const claimed = await tx.passwordReset.deleteMany({
        where: { tokenHash: reset.tokenHash, expiresAt: { gt: new Date() } },
      });
      if (!claimed.count)
        throw new HttpError(400, "Este link já foi utilizado.");
      await tx.passwordCredential.update({
        where: { userId: reset.userId },
        data: { passwordHash },
      });
      await tx.webSession.deleteMany({ where: { userId: reset.userId } });
      await tx.auditEvent.create({
        data: {
          userId: reset.userId,
          action: "PASSWORD_RECOVERED",
          detail:
            "Senha administrativa recuperada e sessões anteriores encerradas.",
        },
      });
    });
  }
  async drainMail() {
    await Promise.allSettled([...this.pendingMail]);
  }
  async remove(actorId: string, targetId: string) {
    await this.changeAccess(actorId, targetId, "remove");
  }
  async setActive(actorId: string, targetId: string, active: boolean) {
    await this.changeAccess(
      actorId,
      targetId,
      active ? "reactivate" : "suspend",
    );
  }
  private async requireActiveAdmin(
    tx: import("../generated/prisma/client.js").Prisma.TransactionClient,
    actorId: string,
  ) {
    return requireAdministrator(tx, actorId);
  }
  private async changeAccess(
    actorId: string,
    targetId: string,
    action: "remove" | "suspend" | "reactivate",
  ) {
    if (actorId === targetId)
      throw new HttpError(
        409,
        "Você não pode suspender ou remover a própria conta administrativa.",
      );
    await this.database.$transaction(
      async (tx) => {
        await this.requireActiveAdmin(tx, actorId);
        const target = await tx.user.findFirst({
          where: { id: targetId, role: "ADMIN", removedAt: null },
          include: { adminRole: true },
        });
        if (!target)
          throw new HttpError(404, "Conta administrativa não encontrada.");
        if (
          action !== "reactivate" &&
          target.active &&
          target.adminRole?.code === "ADMINISTRADOR" &&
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
        if (action !== "remove" && target.active === (action === "reactivate"))
          throw new HttpError(
            409,
            "A conta já está nesta situação. Atualize a lista.",
          );
        await tx.user.update({
          where: { id: targetId },
          data:
            action === "remove"
              ? { active: false, removedAt: new Date() }
              : { active: action === "reactivate" },
        });
        if (action !== "reactivate") {
          await tx.webSession.deleteMany({ where: { userId: targetId } });
          await tx.passwordReset.deleteMany({ where: { userId: targetId } });
        }
        if (action === "remove")
          await tx.passwordCredential.deleteMany({
            where: { userId: targetId },
          });
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            action:
              action === "remove"
                ? "ADMIN_REMOVED"
                : action === "suspend"
                  ? "ADMIN_SUSPENDED"
                  : "ADMIN_REACTIVATED",
            detail: `Acesso administrativo de ${target.name} (${target.email ?? target.id}) ${action === "remove" ? "removido" : action === "suspend" ? "suspenso" : "reativado"}. Histórico preservado.`,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }
}
