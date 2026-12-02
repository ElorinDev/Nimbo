import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { ErrorRequestHandler, Request, Response } from "express";
import type { PrismaClient, User } from "../generated/prisma/client.js";
import type { PortalBot } from "../bot.js";
import {
  isCommandMode,
  isValidPrefix,
  SettingsRepository,
} from "../settings.js";
import {
  hashPassword,
  HttpError,
  newSession,
  publicUser,
  readSessionCookie,
  sessionCookie,
  sessionLifetime,
  text,
  tokenHash,
  validateIdentity,
  validatePassword,
  verifyPassword,
} from "./auth.js";
import type { Overview, PortalGuild } from "./contracts.js";

export interface PortalOptions {
  database: PrismaClient;
  repository: SettingsRepository;
  bot: PortalBot;
  origin: string;
  development: boolean;
}

function userFor(response: Response): User {
  const user = response.locals.user as User | undefined;
  if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
  return user;
}

function adminFor(response: Response): User {
  const user = userFor(response);
  if (user.role !== "ADMIN")
    throw new HttpError(403, "Esta ação está disponível para a administração.");
  return user;
}

function bodyFor(request: Request): Record<string, unknown> {
  if (
    !request.body ||
    typeof request.body !== "object" ||
    Array.isArray(request.body)
  ) {
    throw new HttpError(400, "Preencha os campos do formulário.");
  }
  return request.body as Record<string, unknown>;
}

function routeId(request: Request): string {
  const id = request.params.id;
  if (typeof id !== "string" || id.length > 191)
    throw new HttpError(400, "Identificador inválido.");
  return id;
}

export function createPortalApp(options: PortalOptions) {
  const { database, repository, bot } = options;
  const app = express();
  const origin = new URL(options.origin);
  const allowedOrigins = new Set([origin.origin]);
  if (["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
    for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
      const alias = new URL(origin);
      alias.hostname = hostname;
      allowedOrigins.add(alias.origin);
    }
  }
  const allowedHosts = new Set(
    [...allowedOrigins].map((value) => new URL(value).host),
  );
  const cookieOptions = {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: origin.protocol === "https:",
    path: "/",
  };
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(
    helmet({
      strictTransportSecurity:
        origin.protocol === "https:" ? { maxAge: 15552000 } : false,
      contentSecurityPolicy: options.development
        ? false
        : {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", "https://cdn.discordapp.com", "data:"],
              fontSrc: ["'self'"],
              connectSrc: ["'self'"],
              upgradeInsecureRequests: null,
            },
          },
    }),
  );
  app.use((request, response, next) => {
    if (!allowedHosts.has(request.get("host") ?? "")) {
      response
        .status(403)
        .json({ error: "Acesse o portal pelo endereço configurado." });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "16kb" }));
  app.use("/api", (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      !allowedOrigins.has(request.get("origin") ?? "")
    ) {
      response
        .status(403)
        .json({ error: "Recarregue o portal antes de continuar." });
      return;
    }
    next();
  });
  app.use(
    ["/api/auth/login", "/api/auth/setup"],
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 20,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        error:
          "Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.",
      },
    }),
  );
  app.use("/api", async (request, response, next) => {
    const token = readSessionCookie(request.get("cookie"));
    if (token) {
      const hash = tokenHash(token);
      const session = await database.webSession.findUnique({
        where: { tokenHash: hash },
        include: { user: true },
      });
      if (session && session.expiresAt > new Date() && session.user.active) {
        response.locals.user = session.user;
        response.locals.sessionHash = hash;
      } else {
        await database.webSession.deleteMany({ where: { tokenHash: hash } });
        response.clearCookie(sessionCookie, cookieOptions);
      }
    }
    next();
  });
  app.get("/api/health", (_request, response) =>
    response.json({ status: "ok", application: "Nimbo" }),
  );
  app.get("/api/session", async (_request, response) => {
    const user = response.locals.user as User | undefined;
    response.json({
      setupRequired: (await database.user.count()) === 0,
      user: user ? publicUser(user) : null,
    });
  });
  app.post("/api/auth/setup", async (request, response) => {
    if (
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        request.socket.remoteAddress ?? "",
      )
    ) {
      throw new HttpError(
        403,
        "Crie a primeira conta no computador que executa o Nimbo.",
      );
    }
    const body = bodyFor(request);
    const identity = validateIdentity(body);
    const passwordHash = await hashPassword(validatePassword(body.password));
    const session = newSession();
    const user = await database.$transaction(async (transaction) => {
      if ((await transaction.user.count()) > 0)
        throw new HttpError(
          409,
          "A conta administradora já foi criada. Entre no portal.",
        );
      const created = await transaction.user.create({
        data: {
          ...identity,
          role: "ADMIN",
          credential: { create: { passwordHash } },
          sessions: {
            create: { tokenHash: session.hash, expiresAt: session.expiresAt },
          },
        },
      });
      await transaction.auditEvent.create({
        data: {
          userId: created.id,
          action: "PORTAL_CREATED",
          detail: "Portal configurado e conta administradora criada.",
        },
      });
      return created;
    });
    response.cookie(sessionCookie, session.token, {
      ...cookieOptions,
      maxAge: sessionLifetime,
    });
    response.status(201).json({ user: publicUser(user) });
  });
  app.post("/api/auth/login", async (request, response) => {
    const body = bodyFor(request);
    const email = text(body.email).toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || email.length > 191 || password.length > 128)
      throw new HttpError(400, "Confira seu email e sua senha.");
    const user = await database.user.findUnique({
      where: { email },
      include: { credential: true },
    });
    const valid = await verifyPassword(
      password,
      user?.credential?.passwordHash,
    );
    if (!user?.active || !valid)
      throw new HttpError(401, "Email ou senha inválidos.");
    const session = newSession();
    await database.$transaction([
      database.webSession.create({
        data: {
          tokenHash: session.hash,
          userId: user.id,
          expiresAt: session.expiresAt,
        },
      }),
      database.auditEvent.create({
        data: {
          userId: user.id,
          action: "LOGIN",
          detail: "Acesso ao portal realizado.",
        },
      }),
    ]);
    response.cookie(sessionCookie, session.token, {
      ...cookieOptions,
      maxAge: sessionLifetime,
    });
    response.json({ user: publicUser(user) });
  });
  app.post("/api/auth/logout", async (_request, response) => {
    const hash = response.locals.sessionHash as string | undefined;
    if (hash)
      await database.webSession.deleteMany({ where: { tokenHash: hash } });
    response.clearCookie(sessionCookie, cookieOptions);
    response.json({ success: true });
  });

  async function visibleGuilds(user: User): Promise<PortalGuild[]> {
    const live = bot.guilds();
    const known = new Set(
      (await database.guild.findMany({ select: { id: true } })).map(
        (guild) => guild.id,
      ),
    );
    for (const guild of live) {
      if (!known.has(guild.id)) await repository.get(guild.id);
    }
    const rows = await database.guild.findMany({
      where:
        user.role === "ADMIN"
          ? {}
          : { assignments: { some: { userId: user.id } } },
      include: {
        commandSettings: true,
        assignments: {
          include: { user: { select: { id: true, name: true } } },
        },
      },
      orderBy: { createdAt: "asc" },
    });
    const liveById = new Map(live.map((guild) => [guild.id, guild]));
    return Promise.all(
      rows.map(async (row) => {
        const current = liveById.get(row.id);
        const settings = row.commandSettings ?? (await repository.get(row.id));
        return {
          id: row.id,
          name: current?.name ?? `Servidor ${row.id}`,
          iconUrl: current?.iconUrl ?? null,
          members: current?.members ?? null,
          installed: Boolean(current),
          settings: {
            mode: settings.mode,
            prefix: settings.prefix,
            updatedAt: settings.updatedAt.toISOString(),
          },
          clients:
            user.role === "ADMIN"
              ? row.assignments.map((assignment) => assignment.user)
              : [],
        };
      }),
    );
  }
  app.get("/api/overview", async (_request, response) => {
    const user = userFor(response);
    const guilds = await visibleGuilds(user);
    const clients =
      user.role === "ADMIN"
        ? await database.user.findMany({
            where: { role: "CLIENT" },
            include: { assignments: true },
            orderBy: { createdAt: "desc" },
          })
        : [];
    const events = await database.auditEvent.findMany({
      where:
        user.role === "ADMIN"
          ? {}
          : {
              OR: [
                { userId: user.id },
                { guildId: { in: guilds.map((guild) => guild.id) } },
              ],
            },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const overview: Overview = {
      user: publicUser(user),
      bot: bot.status(),
      guilds,
      clients: clients.map((client) => ({
        ...publicUser(client),
        guildIds: client.assignments.map((assignment) => assignment.guildId),
      })),
      events: events.map((event) => ({
        id: event.id,
        action: event.action,
        detail: event.detail,
        author: event.user?.name ?? "Sistema",
        guildId: event.guildId,
        createdAt: event.createdAt.toISOString(),
      })),
    };
    response.json(overview);
  });
  app.patch("/api/guilds/:id/settings", async (request, response) => {
    const user = userFor(response);
    const guildId = routeId(request);
    if (!(await database.guild.findUnique({ where: { id: guildId } })))
      throw new HttpError(404, "Servidor não encontrado.");
    if (
      user.role !== "ADMIN" &&
      !(await database.guildAssignment.findUnique({
        where: { guildId_userId: { guildId, userId: user.id } },
      }))
    ) {
      throw new HttpError(403, "Este servidor está vinculado a outra conta.");
    }
    const body = bodyFor(request);
    const mode = text(body.mode);
    const prefix = typeof body.prefix === "string" ? body.prefix : "";
    if (!isCommandMode(mode) || !isValidPrefix(prefix))
      throw new HttpError(
        400,
        "Escolha uma forma de acesso e um prefixo válido com até 12 caracteres.",
      );
    if (!bot.status().prefixCommandsEnabled && mode !== "SLASH")
      throw new HttpError(
        400,
        "Os comandos por prefixo estão indisponíveis. Escolha /ajuda.",
      );
    const settings = await repository.setConfiguration(
      guildId,
      mode,
      prefix,
      user.id,
    );
    response.json({
      mode: settings.mode,
      prefix: settings.prefix,
      updatedAt: settings.updatedAt.toISOString(),
    });
  });

  async function selectedGuildIds(
    body: Record<string, unknown>,
  ): Promise<string[]> {
    if (
      !Array.isArray(body.guildIds) ||
      body.guildIds.length > 100 ||
      body.guildIds.some(
        (id) => typeof id !== "string" || !/^\d{17,20}$/u.test(id),
      )
    ) {
      throw new HttpError(400, "Confira os servidores selecionados.");
    }
    const ids = [...new Set(body.guildIds as string[])];
    const known = new Set([
      ...bot.guilds().map((guild) => guild.id),
      ...(await database.guild.findMany({ select: { id: true } })).map(
        (guild) => guild.id,
      ),
    ]);
    if (ids.some((id) => !known.has(id)))
      throw new HttpError(
        400,
        "Adicione o Nimbo ao servidor antes de vinculá-lo a um cliente.",
      );
    return ids;
  }
  app.post("/api/clients", async (request, response) => {
    const actor = adminFor(response);
    const body = bodyFor(request);
    const identity = validateIdentity(body);
    const passwordHash = await hashPassword(validatePassword(body.password));
    const guildIds = await selectedGuildIds(body);
    const user = await database.$transaction(async (transaction) => {
      const created = await transaction.user.create({
        data: {
          ...identity,
          role: "CLIENT",
          credential: { create: { passwordHash } },
          assignments: {
            create: guildIds.map((id) => ({
              guild: { connectOrCreate: { where: { id }, create: { id } } },
            })),
          },
        },
      });
      await transaction.auditEvent.create({
        data: {
          userId: actor.id,
          action: "CLIENT_CREATED",
          detail: `Cliente ${identity.name} cadastrado.`,
        },
      });
      return created;
    });
    response.status(201).json({ user: publicUser(user) });
  });
  app.patch("/api/clients/:id", async (request, response) => {
    const actor = adminFor(response);
    const id = routeId(request);
    if (!(await database.user.findFirst({ where: { id, role: "CLIENT" } })))
      throw new HttpError(404, "Cliente não encontrado.");
    const body = bodyFor(request);
    const identity = validateIdentity(body);
    if (typeof body.active !== "boolean")
      throw new HttpError(400, "Escolha o estado da conta.");
    const active = body.active;
    const guildIds = await selectedGuildIds(body);
    const passwordHash = body.password
      ? await hashPassword(validatePassword(body.password))
      : undefined;
    const user = await database.$transaction(async (transaction) => {
      const updated = await transaction.user.update({
        where: { id },
        data: { ...identity, active },
      });
      if (passwordHash)
        await transaction.passwordCredential.upsert({
          where: { userId: id },
          create: { userId: id, passwordHash },
          update: { passwordHash },
        });
      if (!active || passwordHash)
        await transaction.webSession.deleteMany({ where: { userId: id } });
      await transaction.guildAssignment.deleteMany({ where: { userId: id } });
      for (const guildId of guildIds) {
        await transaction.guild.upsert({
          where: { id: guildId },
          create: { id: guildId },
          update: {},
        });
        await transaction.guildAssignment.create({
          data: { guildId, userId: id },
        });
      }
      await transaction.auditEvent.create({
        data: {
          userId: actor.id,
          action: "CLIENT_UPDATED",
          detail: `Cadastro de ${identity.name} atualizado.`,
        },
      });
      return updated;
    });
    response.json({ user: publicUser(user) });
  });
  app.patch("/api/account", async (request, response) => {
    const user = userFor(response);
    const body = bodyFor(request);
    const identity = validateIdentity(body);
    let passwordHash: string | undefined;
    if (body.password) {
      const password = validatePassword(body.password);
      const credential = await database.passwordCredential.findUnique({
        where: { userId: user.id },
      });
      const currentPassword =
        typeof body.currentPassword === "string" &&
        body.currentPassword.length <= 128
          ? body.currentPassword
          : "";
      if (!(await verifyPassword(currentPassword, credential?.passwordHash)))
        throw new HttpError(400, "Confira sua senha atual.");
      passwordHash = await hashPassword(password);
    }
    const renewed = passwordHash ? newSession() : undefined;
    const updated = await database.$transaction(async (transaction) => {
      const account = await transaction.user.update({
        where: { id: user.id },
        data: identity,
      });
      if (passwordHash && renewed) {
        await transaction.passwordCredential.update({
          where: { userId: user.id },
          data: { passwordHash },
        });
        await transaction.webSession.deleteMany({ where: { userId: user.id } });
        await transaction.webSession.create({
          data: {
            userId: user.id,
            tokenHash: renewed.hash,
            expiresAt: renewed.expiresAt,
          },
        });
      }
      await transaction.auditEvent.create({
        data: {
          userId: user.id,
          action: "ACCOUNT_UPDATED",
          detail: "Dados da conta atualizados.",
        },
      });
      return account;
    });
    if (renewed)
      response.cookie(sessionCookie, renewed.token, {
        ...cookieOptions,
        maxAge: sessionLifetime,
      });
    response.json({ user: publicUser(updated) });
  });
  app.use("/api", () => {
    throw new HttpError(404, "Esta operação não foi encontrada.");
  });
  const errors: ErrorRequestHandler = (
    error: unknown,
    _request,
    response,
    _next,
  ) => {
    if (error instanceof HttpError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002"
    ) {
      response.status(409).json({ error: "Este email já está cadastrado." });
      return;
    }
    if (error instanceof SyntaxError) {
      response.status(400).json({ error: "Confira os dados enviados." });
      return;
    }
    if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      error.status === 413
    ) {
      response
        .status(413)
        .json({
          error:
            "O formulário excedeu o tamanho permitido. Reduza os dados enviados.",
        });
      return;
    }
    console.error(
      "[Nimbo] Falha no portal.",
      error instanceof Error ? error.name : "Erro desconhecido.",
    );
    response.status(500).json({
      error: "Ocorreu um problema ao salvar. Tente novamente em instantes.",
    });
  };
  app.use(errors);
  return app;
}
