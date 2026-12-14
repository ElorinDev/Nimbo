import type {
  PrismaClient,
  GuildCommandSettings,
} from "./generated/prisma/client.js";
import type { CommandMode } from "./generated/prisma/enums.js";
import { commandCatalog, missingFeatures } from "./command-catalog.js";
import { guildEntitlement } from "./billing/entitlements.js";
import { HttpError } from "./portal/auth.js";
import { isValidPrefix, prefixValidationMessage } from "./prefix.js";
export { isValidPrefix } from "./prefix.js";

export type Settings = GuildCommandSettings;
export type { CommandMode };

export const commandModes: readonly CommandMode[] = ["SLASH", "PREFIX", "BOTH"];

export function isCommandMode(value: string): value is CommandMode {
  return commandModes.some((mode) => mode === value);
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
  constructor(readonly database: PrismaClient) {}

  async getForExecution(guildId: string): Promise<Settings> {
    const settings = await this.get(guildId);
    if (settings.mode === "SLASH") return settings;
    const plan = await guildEntitlement(this.database, guildId);
    return plan.features.includes("CUSTOM_PREFIX")
      ? settings
      : { ...settings, mode: "SLASH" as const };
  }

  async getHelpData(guildId: string) {
    const settings = await this.get(guildId);
    const entitlement = await guildEntitlement(this.database, guildId);
    const blocked = await this.database.planCommandBlock.findMany({
      where: { planId: entitlement.planId },
    });
    return {
      commands: commandCatalog
        .filter(
          (spec) =>
            !missingFeatures(spec, entitlement.features).length &&
            !blocked.some((row) => row.command === spec[0]),
        )
        .map(([name]) => name),
      settings: entitlement.features.includes("CUSTOM_PREFIX")
        ? settings
        : { ...settings, mode: "SLASH" as const },
      entitlement,
    };
  }

  private async requirePrefix(guildId: string) {
    if (
      !(await guildEntitlement(this.database, guildId)).features.includes(
        "CUSTOM_PREFIX",
      )
    )
      throw new HttpError(
        403,
        "O plano deste servidor não inclui prefixo personalizado. Consulte Planos e cobrança no portal.",
      );
  }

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
    if (mode !== "SLASH") await this.requirePrefix(guildId);
    return this.database.guildCommandSettings.update({
      where: { guildId },
      data: { mode },
    });
  }

  async setPrefix(guildId: string, prefix: string): Promise<Settings> {
    await this.requirePrefix(guildId);
    if (!isValidPrefix(prefix)) {
      throw new Error(prefixValidationMessage);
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
