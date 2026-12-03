import { ActivityType, Client, Events, GatewayIntentBits } from "discord.js";
import { readBotConfig } from "./config.js";
import {
  handleInteraction,
  handleMessage,
  reportInteractionError,
} from "./handlers.js";
import type { SettingsRepository } from "./settings.js";
import type { BotStatus } from "./portal/contracts.js";

export interface BotGuild {
  id: string;
  name: string;
  iconUrl: string | null;
  members: number;
  ownerId?: string;
  ownerName?: string | null;
}

export interface PortalBot {
  status(): BotStatus;
  guilds(): BotGuild[];
}

export class NimboBot implements PortalBot {
  private client: Client | undefined;
  private tasks = new Set<Promise<unknown>>();
  private stopping = false;

  private track(task: Promise<unknown>) {
    this.tasks.add(task);
    void task.then(
      () => this.tasks.delete(task),
      () => this.tasks.delete(task),
    );
  }
  private prefixEnabled = process.env.ENABLE_PREFIX_COMMANDS !== "false";

  constructor(private readonly repository: SettingsRepository) {}

  async start(): Promise<void> {
    this.stopping = false;
    const config = readBotConfig();
    this.prefixEnabled = config.prefixCommandsEnabled;
    const intents = [GatewayIntentBits.Guilds];
    if (config.prefixCommandsEnabled)
      intents.push(
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      );
    const client = new Client({
      intents,
      allowedMentions: { parse: [], repliedUser: false },
      presence: {
        activities: [{ name: "/ajuda • nimbo", type: ActivityType.Listening }],
      },
    });
    this.client = client;
    client.once(Events.ClientReady, (ready) => {
      console.info(
        `[Nimbo] ${ready.user.tag} conectado a ${ready.guilds.cache.size} servidor(es).`,
      );
      this.track(
        (async () => {
          for (const guild of ready.guilds.cache.values()) {
            if (this.stopping) break;
            await ready.users.fetch(guild.ownerId).catch(() => null);
          }
        })(),
      );
    });
    client.on(Events.GuildCreate, (guild) => {
      if (!this.stopping)
        this.track(client.users.fetch(guild.ownerId).catch(() => null));
    });
    client.on(Events.GuildUpdate, (_old, guild) => {
      if (!this.stopping)
        this.track(client.users.fetch(guild.ownerId).catch(() => null));
    });
    client.on(Events.InteractionCreate, (interaction) => {
      if (this.stopping) return;
      this.track(
        handleInteraction(
          interaction,
          this.repository,
          this.prefixEnabled,
        ).catch((error: unknown) => reportInteractionError(interaction, error)),
      );
    });
    client.on(Events.MessageCreate, (message) => {
      if (this.stopping) return;
      this.track(
        handleMessage(message, this.repository, this.prefixEnabled).catch(
          (error: unknown) => {
            console.error(
              "[Nimbo] Falha no comando por prefixo.",
              error instanceof Error ? error.message : "Erro desconhecido.",
            );
          },
        ),
      );
    });
    client.on(Events.Error, (error) =>
      console.error("[Nimbo] Falha na conexão Discord.", error.message),
    );
    try {
      await client.login(config.token);
    } catch (error) {
      await client.destroy();
      throw error;
    }
  }

  status(): BotStatus {
    const applicationId = process.env.DISCORD_APPLICATION_ID?.trim();
    const invite = applicationId
      ? new URL("https://discord.com/oauth2/authorize")
      : null;
    if (invite && applicationId) {
      invite.search = new URLSearchParams({
        client_id: applicationId,
        scope: "bot applications.commands",
        permissions: "84992",
      }).toString();
    }
    const online = this.client?.isReady() ?? false;
    const ping = this.client?.ws.ping ?? -1;
    return {
      online,
      configured: Boolean(applicationId && process.env.DISCORD_TOKEN?.trim()),
      name: this.client?.user?.username ?? "Nimbo",
      latency: online && ping >= 0 ? ping : null,
      uptimeSeconds: Math.floor((this.client?.uptime ?? 0) / 1000),
      prefixCommandsEnabled: this.prefixEnabled,
      inviteUrl: invite?.href ?? null,
    };
  }

  guilds(): BotGuild[] {
    return [...(this.client?.guilds.cache.values() ?? [])].map((guild) => ({
      id: guild.id,
      name: guild.name,
      iconUrl: guild.iconURL({ size: 128 }),
      members: guild.memberCount,
      ownerId: guild.ownerId,
      ownerName:
        this.client?.users.cache.get(guild.ownerId)?.globalName ??
        this.client?.users.cache.get(guild.ownerId)?.username ??
        null,
    }));
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.client?.destroy();
    await Promise.allSettled(this.tasks);
  }
}
