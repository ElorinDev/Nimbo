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
  async invite(admin: User, requestId: string) {
    const token = randomBytes(32).toString("hex"),
      expiresAt = new Date(Date.now() + 48 * 3600000);
    const request = await this.database.$transaction(async (tx) => {
      const row = await tx.adminAccessRequest.findUnique({
        where: { id: requestId },
      });
      if (!row || row.status === "REGISTERED")
        throw new HttpError(404, "Solicitação não disponível.");
      if (await tx.user.findUnique({ where: { email: row.email } }))
        throw new HttpError(409, "Este email já possui uma conta no portal.");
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
        create: { tokenHash: tokenHash(token), requestId: row.id, expiresAt },
        update: { tokenHash: tokenHash(token), expiresAt },
      });
      await tx.auditEvent.create({
        data: {
          userId: admin.id,
          action: "ADMIN_INVITED",
          detail: "Solicitação administrativa aprovada e convite emitido.",
        },
      });
      return row;
    });
    const url = `${this.origin}/administracao#cadastro?token=${token}`;
    let emailSent = false;
    if (this.mailer.ready) {
      try {
        await this.mailer.send(
          request.email,
          "Seu convite para administrar o Nimbo",
          `Olá, ${request.name}.\n\nSeu acesso administrativo foi aprovado. Crie sua senha pelo link abaixo, válido por 48 horas.\n\n${url}\n\nSe você não solicitou este acesso, ignore esta mensagem.`,
        );
        emailSent = true;
      } catch {
        console.error(
          "[Nimbo] Não foi possível enviar um convite administrativo por email.",
        );
      }
    }
    return { url, emailSent, expiresAt: expiresAt.toISOString() };
  }
  async preview(token: string) {
    if (!/^[a-f0-9]{64}$/u.test(token))
      throw new HttpError(400, "Convite inválido ou expirado.");
    const invite = await this.database.adminInvite.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { request: true },
    });
    if (
      !invite ||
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
      const claimed = await tx.adminInvite.deleteMany({
        where: {
          tokenHash: tokenHash(token),
          expiresAt: { gt: new Date() },
          request: { status: "APPROVED" },
        },
      });
      if (!claimed.count)
        throw new HttpError(400, "Convite inválido ou já utilizado.");
      const user = await tx.user.create({
        data: {
          ...identity,
          role: "ADMIN",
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
      const row = await tx.adminAccessRequest.findUnique({ where: { id } });
      if (!row || row.status === "REGISTERED")
        throw new HttpError(404, "Solicitação não disponível.");
      await tx.adminInvite.deleteMany({ where: { requestId: id } });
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
    if (actorId === targetId)
      throw new HttpError(
        409,
        "Você não pode remover a própria conta administrativa.",
      );
    await this.database.$transaction(
      async (tx) => {
        const actor = await tx.user.findFirst({
          where: { id: actorId, role: "ADMIN", active: true, removedAt: null },
        });
        if (!actor)
          throw new HttpError(
            403,
            "Seu acesso administrativo não está mais disponível.",
          );
        const target = await tx.user.findFirst({
          where: { id: targetId, role: "ADMIN", removedAt: null },
        });
        if (!target)
          throw new HttpError(404, "Conta administrativa não encontrada.");
        if (
          target.active &&
          (await tx.user.count({
            where: { role: "ADMIN", active: true, removedAt: null },
          })) <= 1
        )
          throw new HttpError(
            409,
            "É necessário manter pelo menos um administrador ativo.",
          );
        await tx.user.update({
          where: { id: targetId },
          data: { active: false, removedAt: new Date() },
        });
        await tx.webSession.deleteMany({ where: { userId: targetId } });
        await tx.passwordReset.deleteMany({ where: { userId: targetId } });
        await tx.passwordCredential.deleteMany({ where: { userId: targetId } });
        await tx.auditEvent.create({
          data: {
            userId: actorId,
            action: "ADMIN_REMOVED",
            detail: `Acesso administrativo de ${target.name} (${target.email ?? target.id}) removido. Histórico preservado.`,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }
}
