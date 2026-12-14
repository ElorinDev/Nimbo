import {
  InteractionContextType,
  SlashCommandBuilder,
  PermissionFlagsBits as P,
  Routes,
  type REST,
  type APIApplicationCommand,
} from "discord.js";
import { commandCatalog, type CommandName } from "./command-catalog.js";

export const helpCommand = new SlashCommandBuilder()
  .setName("ajuda")
  .setDescription("Conheça as funções, o plano e a ajuda deste servidor.")
  .setContexts(InteractionContextType.Guild);

export const commandPermissions: Partial<Record<CommandName, bigint>> = {
  ban: P.BanMembers,
  kick: P.KickMembers,
  mute: P.ModerateMembers,
  limpar: P.ManageMessages,
  assumir: P.ManageThreads,
  configurar: P.ManageGuild,
  backup: P.Administrator,
  restaurar: P.Administrator,
  enquete: P.Administrator,
  sorteio: P.Administrator,
};
export function commandDefinitions(guild = false) {
  const commands = [helpCommand];
  for (const [name, , description] of commandCatalog) {
    const cmd = new SlashCommandBuilder()
      .setName(name)
      .setDescription(description)
      .setContexts(InteractionContextType.Guild);
    const permission = commandPermissions[name];
    if (permission) cmd.setDefaultMemberPermissions(permission);
    const mod = ["ban", "kick", "mute"].includes(name);
    if (mod || name === "usuario" || name === "avatar")
      cmd.addUserOption((o) =>
        o
          .setName("membro")
          .setDescription("Membro deste servidor")
          .setRequired(mod),
      );
    if (name === "mute")
      cmd.addIntegerOption((o) =>
        o
          .setName("minutos")
          .setDescription("Duração do silêncio")
          .setMinValue(1)
          .setMaxValue(40320)
          .setRequired(true),
      );
    if (mod)
      cmd.addStringOption((o) =>
        o
          .setName("motivo")
          .setDescription("Motivo da ação")
          .setMaxLength(400)
          .setRequired(true),
      );
    if (name === "limpar")
      cmd.addIntegerOption((o) =>
        o
          .setName("quantidade")
          .setDescription("Número de mensagens recentes")
          .setMinValue(1)
          .setMaxValue(100)
          .setRequired(true),
      );
    if (name === "enquete" || name === "sorteio") {
      cmd.addStringOption((o) =>
        o
          .setName("titulo")
          .setDescription(
            name === "enquete" ? "Pergunta da enquete" : "Prêmio do sorteio",
          )
          .setMaxLength(70)
          .setRequired(true),
      );
      cmd.addIntegerOption((o) =>
        o
          .setName("minutos")
          .setDescription("Duração em minutos")
          .setMinValue(2)
          .setMaxValue(525600)
          .setRequired(true),
      );
      if (name === "sorteio")
        cmd.addIntegerOption((o) =>
          o
            .setName("ganhadores")
            .setDescription("Quantidade de ganhadores (padrão 1)")
            .setMinValue(1)
            .setMaxValue(100),
        );
    }
    commands.push(cmd);
  }
  return commands.map((c) => {
    const data = c.toJSON();
    if (guild) delete data.contexts;
    return data;
  });
}

// Upsert only owned chat commands. Preserve unrelated Discord commands.
export async function syncCommands(
  rest: Pick<REST, "get" | "post">,
  applicationId: string,
  guildId?: string,
) {
  const route = guildId
    ? Routes.applicationGuildCommands(applicationId, guildId)
    : Routes.applicationCommands(applicationId);
  const existing = (await rest.get(route)) as APIApplicationCommand[];
  const definitions = commandDefinitions(!!guildId);
  let changed = 0;
  for (const data of definitions) {
    const old = existing.find((c) => c.type === 1 && c.name === data.name);
    const same =
      old &&
      old.description === data.description &&
      (old.default_member_permissions ?? null) ===
        (data.default_member_permissions ?? null) &&
      (guildId ||
        JSON.stringify(old.contexts) === JSON.stringify(data.contexts)) &&
      (old.options?.length ?? 0) === data.options?.length &&
      data.options.every((opt, n) => {
        const prev = old.options?.[n];
        return (
          prev &&
          prev.name === opt.name &&
          prev.description === opt.description &&
          prev.type === opt.type &&
          (Reflect.get(prev, "required") ?? false) ===
            (Reflect.get(opt, "required") ?? false) &&
          ["min_value", "max_value", "max_length"].every(
            (k) => Reflect.get(prev, k) === Reflect.get(opt, k),
          )
        );
      });
    if (same) continue;
    await rest.post(route, { body: data });
    changed++;
  }
  return { changed, total: definitions.length };
}
