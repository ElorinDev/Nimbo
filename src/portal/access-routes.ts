import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { User } from "../generated/prisma/client.js";
import {
  HttpError,
  newSession,
  readSessionCookie,
  sessionLifetime,
  text,
} from "./auth.js";
import { AdminAccounts } from "./accounts.js";
import { DiscordAccess } from "./discord.js";

function admin(response: Response): User {
  const user = response.locals.user as User | undefined;
  if (!user || user.role !== "ADMIN")
    throw new HttpError(
      user ? 403 : 401,
      "Entre com uma conta administrativa para continuar.",
    );
  return user;
}
export function registerAccessRoutes(
  app: Express,
  discord: DiscordAccess,
  accounts: AdminAccounts,
) {
  const database = accounts.database,
    origin = new URL(accounts.origin);
  const limited = rateLimit({
    windowMs: 15 * 60000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    },
  });
  app.use(
    [
      "/api/auth/discord/start",
      "/api/auth/discord/callback",
      "/api/auth/access-request",
      "/api/auth/register",
      "/api/auth/forgot",
      "/api/auth/reset",
      "/api/auth/invite",
    ],
    limited,
  );
  app.get("/api/auth/options", (_request, response) =>
    response.json({
      discordReady: discord.ready,
      recoveryReady: accounts.mailer.ready,
    }),
  );
  app.get("/api/auth/discord/start", async (request, response) => {
    if (response.locals.portalRole !== "CLIENT")
      throw new HttpError(
        403,
        "Use a área do cliente para acessar pelo Discord.",
      );
    const intent = text(request.query.intent),
      user = response.locals.user as User | undefined;
    const action =
      intent === "link" ? "LINK" : intent === "install" ? "INSTALL" : "LOGIN";
    const guildId =
      action === "INSTALL" ? text(request.query.guildId) : undefined;
    if (request.get("host") !== origin.host) {
      const canonical = new URL("/api/client/auth/discord/start", origin);
      if (action !== "LOGIN") canonical.searchParams.set("intent", intent);
      if (guildId) canonical.searchParams.set("guildId", guildId);
      response.redirect(302, canonical.href);
      return;
    }
    if (action !== "LOGIN" && (!user || user.role !== "CLIENT"))
      throw new HttpError(401, "Entre na sua conta para continuar.");
    if (
      action === "INSTALL" &&
      !(await discord.managed(user!))?.some((guild) => guild.id === guildId)
    )
      throw new HttpError(
        403,
        "Escolha um servidor que você pode gerenciar no Discord.",
      );
    const started = await discord.begin(
      action,
      action === "LOGIN" ? undefined : (response.locals.sessionHash as string),
      guildId,
    );
    response.cookie("nimbo_oauth_browser", started.browser, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.protocol === "https:",
      path: "/api",
      maxAge: 10 * 60000,
    });
    response.redirect(started.url);
  });
  app.get("/api/auth/discord/callback", async (request, response) => {
    response.clearCookie("nimbo_oauth_browser", {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.protocol === "https:",
      path: "/api",
    });
    try {
      if (
        response.locals.portalRole !== "CLIENT" ||
        request.get("host") !== origin.host ||
        request.query.error
      )
        throw new HttpError(
          400,
          "A autorização do Discord foi cancelada. Você pode tentar novamente.",
        );
      const result = await discord.finish(
        text(request.query.state),
        readSessionCookie(request.get("cookie"), "nimbo_oauth_browser") ?? "",
        text(request.query.code),
      );
      const session = newSession();
      await database.webSession.create({
        data: {
          tokenHash: session.hash,
          userId: result.user.id,
          expiresAt: session.expiresAt,
        },
      });
      response.cookie("nimbo_client_session", session.token, {
        httpOnly: true,
        sameSite: "lax",
        secure: origin.protocol === "https:",
        path: "/",
        maxAge: sessionLifetime,
      });
      response.redirect(
        `${origin.origin}/clientes#${result.installing ? "servers" : "overview"}`,
      );
    } catch (error) {
      const message =
        error instanceof HttpError
          ? error.message
          : "Não foi possível conectar ao Discord. Tente novamente.";
      response.redirect(
        `${origin.origin}/clientes#discord-error?message=${encodeURIComponent(message)}`,
      );
    }
  });
  const adminArea = (response: Response) => {
    if (response.locals.portalRole === "CLIENT")
      throw new HttpError(403, "Use a área de Administração para continuar.");
  };
  app.post("/api/auth/access-request", async (request, response) => {
    adminArea(response);
    await accounts.request(request.body ?? {});
    response.status(202).json({
      message:
        "Solicitação recebida. Um administrador precisa aprovar o acesso e fornecer seu convite.",
    });
  });
  app.post("/api/auth/invite", async (request, response) => {
    adminArea(response);
    const invite = await accounts.preview(text(request.body?.token));
    response.json({ name: invite.request.name, email: invite.request.email });
  });
  app.post("/api/auth/register", async (request, response) => {
    adminArea(response);
    await accounts.register(request.body ?? {});
    response
      .status(201)
      .json({ message: "Conta criada. Entre com seu email e sua senha." });
  });
  app.post("/api/auth/forgot", async (request, response) => {
    adminArea(response);
    await accounts.forgot(text(request.body?.email));
    response.status(202).json({
      message:
        "Se existir uma conta administrativa ativa com esse email, você receberá um link de recuperação.",
    });
  });
  app.post("/api/auth/reset", async (request, response) => {
    adminArea(response);
    await accounts.reset(text(request.body?.token), request.body?.password);
    response.json({
      message: "Senha atualizada. Entre novamente para continuar.",
    });
  });
  app.get("/api/admin-access", async (_request, response) => {
    const actor = admin(response);
    response.json({
      currentUserId: actor.id,
      requests: await database.adminAccessRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          createdAt: true,
          invite: { select: { expiresAt: true } },
        },
      }),
      admins: await database.user.findMany({
        where: { role: "ADMIN", removedAt: null },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
          createdAt: true,
        },
      }),
      mailReady: accounts.mailer.ready,
    });
  });
  app.post("/api/admin-access/:id/approve", async (request, response) =>
    response.json(
      await accounts.invite(admin(response), String(request.params.id)),
    ),
  );
  app.post("/api/admin-access/:id/reject", async (request, response) => {
    await accounts.reject(admin(response), String(request.params.id));
    response.json({ success: true });
  });
  app.delete("/api/admin-access/accounts/:id", async (request, response) => {
    const actor = admin(response);
    if (request.body?.confirm !== true)
      throw new HttpError(400, "Confirme a remoção do acesso administrativo.");
    await accounts.remove(actor.id, String(request.params.id));
    response.json({ success: true });
  });
}
