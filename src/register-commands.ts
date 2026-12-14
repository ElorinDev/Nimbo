import "dotenv/config";
import { REST } from "discord.js";
import { syncCommands } from "./commands.js";
import { readBotConfig } from "./config.js";

async function registerCommands(): Promise<void> {
  const config = readBotConfig();
  const rest = new REST({ version: "10" }).setToken(config.token);
  const result = await syncCommands(rest, config.applicationId, config.guildId);
  console.info("[Nimbo] Comandos sincronizados.", result);
}

void registerCommands().catch(() => {
  console.error("[Nimbo] Falha ao registrar os comandos no Discord.");
  process.exitCode = 1;
});
