import type {
  PrismaClient,
  GuildCommandSettings,
} from "./generated/prisma/client.js";
import type { CommandMode } from "./generated/prisma/enums.js";

export type Settings = GuildCommandSettings;
export type { CommandMode };

export const commandModes: readonly CommandMode[] = ["SLASH", "PREFIX", "BOTH"];

export function isCommandMode(value: string): value is CommandMode {
  return commandModes.some((mode) => mode === value);
}

export function isValidPrefix(value: string): boolean {
  return value.length <= 12 && /^[^\s\p{C}`<>@/\\]{1,12}$/u.test(value);
}

export function effectiveMode(
  mode: CommandMode,
  prefixEnabled: boolean,
): CommandMode {
  return prefixEnabled ? mode : "SLASH";
}

export function isPrefixHelp(content: string, settings: Settings): boolean {
  const text = content.trim();
  return (
    settings.mode !== "SLASH" &&
    text.startsWith(settings.prefix) &&
    text.slice(settings.prefix.length).trim().toLowerCase() === "ajuda"
  );
}

export class SettingsRepository {
  constructor(private readonly database: PrismaClient) {}

  async get(guildId: string): Promise<Settings> {
    await this.database.guild.upsert({
      where: { id: guildId },
      create: { id: guildId },
      update: {},
    });
    return this.database.guildCommandSettings.upsert({
      where: { guildId },
      create: { guildId },
      update: {},
    });
  }

  async setMode(guildId: string, mode: CommandMode): Promise<Settings> {
    if (!isCommandMode(mode)) {
      throw new Error("Modo de comando inválido.");
    }
    await this.get(guildId);
    return this.database.guildCommandSettings.update({
      where: { guildId },
      data: { mode },
    });
  }

  async setPrefix(guildId: string, prefix: string): Promise<Settings> {
    if (!isValidPrefix(prefix)) {
      throw new Error(
        "Use um prefixo válido de 1 a 12 caracteres, como !, ? ou nimbo!.",
      );
    }
    await this.get(guildId);
    return this.database.guildCommandSettings.update({
      where: { guildId },
      data: { prefix },
    });
  }

  async setConfiguration(
    guildId: string,
    mode: CommandMode,
    prefix: string,
    userId: string,
  ): Promise<Settings> {
    if (!isCommandMode(mode) || !isValidPrefix(prefix))
      throw new Error("Configuração de comando inválida.");
    await this.get(guildId);
    const [settings] = await this.database.$transaction([
      this.database.guildCommandSettings.update({
        where: { guildId },
        data: { mode, prefix },
      }),
      this.database.auditEvent.create({
        data: {
          userId,
          guildId,
          action: "COMMAND_UPDATED",
          detail: "Configuração do comando ajuda atualizada.",
        },
      }),
    ]);
    return settings;
  }
}
