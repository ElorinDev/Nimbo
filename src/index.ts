import "dotenv/config";
import { ActivityType, Client, Events, GatewayIntentBits } from "discord.js";
import { readBotConfig } from "./config.js";
import { createDatabase } from "./database.js";
import { handleInteraction, handleMessage, reportInteractionError } from "./handlers.js";
import { SettingsRepository } from "./settings.js";

async function main(): Promise<void> {
  const config = readBotConfig();
  const database = createDatabase();
  const settings = new SettingsRepository(database);
  const intents = [GatewayIntentBits.Guilds];
  if (config.prefixCommandsEnabled) {
    intents.push(GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent);
  }
  const client = new Client({
    intents,
    allowedMentions: { parse: [], repliedUser: false },
    presence: { activities: [{ name: "/ajuda • Central do Nimbo", type: ActivityType.Listening }] },
  });

  client.once(Events.ClientReady, (readyClient) => {
    console.info(`[Nimbo] ${readyClient.user.tag} conectado a ${readyClient.guilds.cache.size} servidor(es).`);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, settings, config.prefixCommandsEnabled)
      .catch((error: unknown) => reportInteractionError(interaction, error));
  });
  client.on(Events.MessageCreate, (message) => {
    void handleMessage(message, settings, config.prefixCommandsEnabled).catch((error: unknown) => {
      console.error("[Nimbo] Falha ao processar o comando por prefixo.", error instanceof Error ? error.message : "Erro desconhecido.");
    });
  });
  client.on(Events.Error, (error) => console.error("[Nimbo] Erro na conexão.", error.message));

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    await client.destroy();
    await database.$disconnect();
  };
  process.once("SIGINT", () => { void shutdown(); });
  process.once("SIGTERM", () => { void shutdown(); });

  try {
    await database.$connect();
    // Confirma a existência das tabelas antes de conectar ao Discord.
    await database.guild.count();
    await client.login(config.token);
  } catch (error) {
    await shutdown();
    throw error;
  }
}

void main().catch((error: unknown) => {
  console.error("[Nimbo] Falha ao iniciar.", error instanceof Error ? error.message : "Erro desconhecido.");
  process.exitCode = 1;
});
