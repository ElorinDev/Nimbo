import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import type { PrismaClient, User } from "../generated/prisma/client.js";
import type { PortalBot } from "../bot.js";
import { SettingsRepository } from "../settings.js";
import { HttpError, tokenHash } from "./auth.js";

export interface DiscordProfile {
  id: string;
  username: string;
  global_name?: string | null;
  email?: string | null;
  verified?: boolean;
}
export interface DiscordGuild {
  id: string;
  name: string;
  icon: string | null;
  owner: boolean;
  permissions: string;
}
export interface DiscordTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
}
export interface DiscordGateway {
  ready: boolean;
  authorize(state: string, challenge: string, guildId?: string): string;
  exchange(code: string, verifier: string): Promise<DiscordTokens>;
  refresh(token: string): Promise<DiscordTokens>;
  profile(token: string): Promise<DiscordProfile>;
  guilds(token: string): Promise<DiscordGuild[]>;
}
export function canManageGuild(guild: DiscordGuild): boolean {
  if (!/^\d{17,20}$/u.test(guild.id) || !/^\d+$/u.test(guild.permissions))
    return false;
  return guild.owner || (BigInt(guild.permissions) & 40n) !== 0n;
}
export class TokenVault {
  readonly ready: boolean;
  constructor(private key = process.env.DISCORD_TOKEN_ENCRYPTION_KEY ?? "") {
    this.ready = /^[a-f0-9]{64}$/iu.test(key);
  }
  seal(value: string) {
    if (!this.ready)
      throw new HttpError(
        503,
        "O acesso pelo Discord ainda está sendo preparado.",
      );
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", Buffer.from(this.key, "hex"), iv);
    const encrypted = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    return [iv, cipher.getAuthTag(), encrypted]
      .map((part) => part.toString("base64url"))
      .join(".");
  }
  open(value: string) {
    try {
      const [iv, tag, data] = value.split(".");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(this.key, "hex"),
        Buffer.from(iv!, "base64url"),
      );
      decipher.setAuthTag(Buffer.from(tag!, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(data!, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new HttpError(
        503,
        "Não foi possível abrir a conexão Discord. Contate a administração.",
      );
    }
  }
}
export class DiscordApi implements DiscordGateway {
  readonly ready: boolean;
  constructor(
    readonly origin: string,
    private applicationId = process.env.DISCORD_APPLICATION_ID ?? "",
    private secret = process.env.DISCORD_CLIENT_SECRET ?? "",
  ) {
    this.ready = /^\d{17,20}$/u.test(applicationId) && Boolean(secret);
  }
  authorize(state: string, challenge: string, guildId?: string) {
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({
      client_id: this.applicationId,
      redirect_uri: `${this.origin}/api/client/auth/discord/callback`,
      response_type: "code",
      scope: `identify email guilds${guildId ? " bot applications.commands" : ""}`,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "consent",
      ...(guildId
        ? {
            guild_id: guildId,
            disable_guild_select: "true",
            permissions: "84992",
            integration_type: "0",
          }
        : {}),
    }).toString();
    return url.href;
  }
  private async token(body: Record<string, string>): Promise<DiscordTokens> {
    const response = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.applicationId,
        client_secret: this.secret,
        ...body,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new HttpError(
        response.status === 400 || response.status === 401 ? 401 : 502,
        "Entre novamente pelo Discord para renovar sua conexão.",
      );
    const data = (await response.json()) as DiscordTokens;
    if (
      !data.access_token ||
      !data.refresh_token ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0 ||
      !["identify", "guilds"].every((scope) =>
        data.scope?.split(" ").includes(scope),
      )
    )
      throw new HttpError(502, "A autorização do Discord está incompleta.");
    return data;
  }
  exchange(code: string, verifier: string) {
    return this.token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: `${this.origin}/api/client/auth/discord/callback`,
    });
  }
  refresh(token: string) {
    return this.token({ grant_type: "refresh_token", refresh_token: token });
  }
  private async get<T>(path: string, token: string): Promise<T> {
    const response = await fetch(`https://discord.com/api/v10${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new HttpError(
        response.status === 401 ? 401 : 502,
        response.status === 401
          ? "Entre novamente pelo Discord para renovar sua conexão."
          : "O Discord está indisponível. Tente novamente em instantes.",
      );
    return response.json() as Promise<T>;
  }
  profile(token: string) {
    return this.get<DiscordProfile>("/users/@me", token);
  }
  async guilds(token: string) {
    const result: DiscordGuild[] = [];
    let after = "0";
    for (let page = 0; page < 50; page++) {
      const rows = await this.get<DiscordGuild[]>(
        `/users/@me/guilds?limit=200&after=${after}`,
        token,
      );
      result.push(...rows);
      if (rows.length < 200) return result;
      const next = rows.at(-1)?.id;
      if (!next || next === after) break;
      after = next;
    }
    throw new HttpError(
      502,
      "Não foi possível consultar todos os servidores do Discord.",
    );
  }
}

export class DiscordAccess {
  private refreshing = new Map<string, Promise<string>>();
  readonly ready: boolean;
  constructor(
    readonly database: PrismaClient,
    readonly bot: PortalBot,
    readonly gateway: DiscordGateway,
    readonly vault: TokenVault,
  ) {
    this.ready = gateway.ready && vault.ready;
  }
  async begin(
    action: "LOGIN" | "LINK" | "INSTALL",
    sessionHash?: string,
    guildId?: string,
  ) {
    if (!this.ready)
      throw new HttpError(
        503,
        "O acesso pelo Discord ainda está sendo preparado.",
      );
    await this.database.oAuthAttempt.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    const state = randomBytes(32).toString("hex"),
      browser = randomBytes(32).toString("hex"),
      verifier = randomBytes(32).toString("base64url");
    await this.database.oAuthAttempt.create({
      data: {
        stateHash: tokenHash(state),
        browserHash: tokenHash(browser),
        verifier: this.vault.seal(verifier),
        action,
        sessionHash: sessionHash ?? null,
        guildId: guildId ?? null,
        expiresAt: new Date(Date.now() + 10 * 60000),
      },
    });
    return {
      browser,
      url: this.gateway.authorize(
        state,
        createHash("sha256").update(verifier).digest("base64url"),
        guildId,
      ),
    };
  }
  async finish(state: string, browser: string, code: string) {
    if (!this.ready)
      throw new HttpError(
        503,
        "O acesso pelo Discord ainda está sendo preparado.",
      );
    if (
      !/^[a-f0-9]{64}$/u.test(state) ||
      !/^[a-f0-9]{64}$/u.test(browser) ||
      !code ||
      code.length > 1000
    )
      throw new HttpError(
        400,
        "Esta autorização expirou. Entre novamente pelo Discord.",
      );
    const attempt = await this.database.oAuthAttempt.findUnique({
      where: { stateHash: tokenHash(state) },
      include: { session: { include: { user: true } } },
    });
    if (
      !attempt ||
      attempt.browserHash !== tokenHash(browser) ||
      attempt.expiresAt <= new Date()
    )
      throw new HttpError(
        400,
        "Esta autorização expirou. Entre novamente pelo Discord.",
      );
    const claimed = await this.database.oAuthAttempt.deleteMany({
      where: {
        stateHash: attempt.stateHash,
        browserHash: attempt.browserHash,
        expiresAt: { gt: new Date() },
      },
    });
    if (!claimed.count)
      throw new HttpError(400, "Esta autorização já foi utilizada.");
    const session = attempt.session;
    if (
      attempt.action !== "LOGIN" &&
      (!session ||
        session.expiresAt <= new Date() ||
        !session.user.active ||
        session.user.role !== "CLIENT")
    )
      throw new HttpError(401, "Entre na sua conta para vincular o Discord.");
    const tokens = await this.gateway.exchange(
      code,
      this.vault.open(attempt.verifier),
    );
    const profile = await this.gateway.profile(tokens.access_token);
    if (!/^\d{17,20}$/u.test(profile.id) || !profile.username)
      throw new HttpError(502, "O Discord retornou uma identidade inválida.");
    const user = await this.database.$transaction(async (tx) => {
      const identity = await tx.discordAccount.findUnique({
        where: { discordId: profile.id },
        include: { user: true },
      });
      let account = identity?.user;
      if (session) {
        const linked = await tx.discordAccount.findUnique({
          where: { userId: session.userId },
        });
        if (
          (identity && identity.userId !== session.userId) ||
          (linked && linked.discordId !== profile.id)
        )
          throw new HttpError(
            409,
            "Esta conta Discord já está vinculada a outro acesso.",
          );
        if (attempt.action === "INSTALL" && !linked)
          throw new HttpError(
            403,
            "Vincule sua conta Discord antes de instalar o bot.",
          );
        const currentSession = await tx.webSession.findUnique({
          where: { tokenHash: session.tokenHash },
          include: { user: true },
        });
        if (
          !currentSession ||
          currentSession.expiresAt <= new Date() ||
          !currentSession.user.active ||
          currentSession.user.role !== "CLIENT"
        )
          throw new HttpError(
            401,
            "Sua sessão expirou. Entre novamente para vincular o Discord.",
          );
        account = currentSession.user;
      }
      if (!account) {
        const email =
          profile.verified && typeof profile.email === "string"
            ? profile.email.trim().toLowerCase()
            : null;
        const collision = email
          ? await tx.user.findUnique({ where: { email } })
          : null;
        if (collision?.role === "CLIENT")
          throw new HttpError(
            409,
            "Você já tem uma conta por email. Entre com ela e vincule o Discord em Minha conta.",
          );
        account = await tx.user.create({
          data: {
            name: (profile.global_name || profile.username).slice(0, 80),
            email: collision ? null : email,
            role: "CLIENT",
          },
        });
      }
      if (!account.active || account.role !== "CLIENT")
        throw new HttpError(
          403,
          "Este acesso não está disponível. Contate a administração.",
        );
      await tx.discordAccount.upsert({
        where: { userId: account.id },
        create: {
          userId: account.id,
          discordId: profile.id,
          username: profile.username.slice(0, 80),
          accessToken: this.vault.seal(tokens.access_token),
          refreshToken: this.vault.seal(tokens.refresh_token),
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
        },
        update: {
          username: profile.username.slice(0, 80),
          accessToken: this.vault.seal(tokens.access_token),
          refreshToken: this.vault.seal(tokens.refresh_token),
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
        },
      });
      await tx.auditEvent.create({
        data: {
          userId: account.id,
          action: "DISCORD_LOGIN",
          detail: "Acesso pelo Discord autorizado.",
        },
      });
      return account;
    });
    return { user, installing: attempt.action === "INSTALL" };
  }
  private async accessToken(userId: string): Promise<string> {
    const linked = await this.database.discordAccount.findUniqueOrThrow({
      where: { userId },
    });
    if (linked.expiresAt.getTime() > Date.now() + 60000)
      return this.vault.open(linked.accessToken);
    const running = this.refreshing.get(userId);
    if (running) return running;
    const refresh = (async () => {
      const tokens = await this.gateway.refresh(
        this.vault.open(linked.refreshToken),
      );
      await this.database.discordAccount.update({
        where: { userId },
        data: {
          accessToken: this.vault.seal(tokens.access_token),
          refreshToken: this.vault.seal(tokens.refresh_token),
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
        },
      });
      return tokens.access_token;
    })().finally(() => this.refreshing.delete(userId));
    this.refreshing.set(userId, refresh);
    return refresh;
  }
  async managed(user: User): Promise<DiscordGuild[] | null> {
    if (
      user.role === "ADMIN" ||
      !(await this.database.discordAccount.findUnique({
        where: { userId: user.id },
      }))
    )
      return null;
    return (await this.gateway.guilds(await this.accessToken(user.id))).filter(
      canManageGuild,
    );
  }
  async synchronize(user: User) {
    const managed = await this.managed(user);
    if (!managed) return [];
    const installedIds = new Set(this.bot.guilds().map((guild) => guild.id));
    // Durante uma interrupção do bot, as comunidades já conhecidas continuam
    // configuráveis se o usuário ainda possuir permissão confirmada no Discord.
    if (!this.bot.status().online)
      for (const guild of await this.database.guild.findMany({
        select: { id: true },
      }))
        installedIds.add(guild.id);
    const installed = managed.filter((guild) => installedIds.has(guild.id));
    const repository = new SettingsRepository(this.database);
    for (const guild of installed) await repository.get(guild.id);
    await this.database.$transaction(async (tx) => {
      await tx.guildAssignment.deleteMany({
        where: {
          userId: user.id,
          guildId: { notIn: installed.map((guild) => guild.id) },
        },
      });
      for (const guild of installed)
        await tx.guildAssignment.upsert({
          where: { guildId_userId: { guildId: guild.id, userId: user.id } },
          create: { guildId: guild.id, userId: user.id },
          update: {},
        });
    });
    return managed
      .filter((guild) => !installedIds.has(guild.id))
      .map((guild) => ({
        id: guild.id,
        name: guild.name,
        iconUrl: guild.icon
          ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png`
          : null,
      }));
  }
  async authorize(user: User, guildId: string) {
    if (user.role === "ADMIN") return;
    const managed = await this.managed(user);
    if (managed && !managed.some((guild) => guild.id === guildId))
      throw new HttpError(
        403,
        "Você precisa de Gerenciar servidor no Discord para configurar esta comunidade.",
      );
    if (
      !(await this.database.guildAssignment.findUnique({
        where: { guildId_userId: { guildId, userId: user.id } },
      }))
    )
      throw new HttpError(
        403,
        "Este servidor não está disponível para sua conta.",
      );
  }
}
