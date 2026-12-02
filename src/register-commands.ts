import "dotenv/config";
import { REST, Routes } from "discord.js";
import { helpCommand } from "./commands.js";
import { readBotConfig } from "./config.js";

async function registerCommands(): Promise<void> {
  const config = readBotConfig();
  const rest = new REST({ version: "10" }).setToken(config.token);
  const route = config.guildId
    ? Routes.applicationGuildCommands(config.applicationId, config.guildId)
    : Routes.applicationCommands(config.applicationId);
  const command = helpCommand.toJSON();
  if (config.guildId) delete command.contexts;

  await rest.put(route, { body: [command] });
  console.info(`[Nimbo] /ajuda registrado ${config.guildId ? "no servidor de desenvolvimento" : "globalmente"}.`);
}

void registerCommands().catch((error: unknown) => {
  console.error("[Nimbo] Falha ao registrar /ajuda.", error instanceof Error ? error.message : "Erro desconhecido.");
  process.exitCode = 1;
});
