import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
} from "discord.js";
import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ClientUser,
  Guild,
  Interaction,
  Message,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
  User,
} from "discord.js";
import { buildPanel, customId, parseCustomId, prefixModal, requiresAdministration } from "./panels.js";
import type { PanelContext, PanelPage } from "./panels.js";
import { effectiveMode, isCommandMode, isPrefixHelp, isValidPrefix } from "./settings.js";
import type { Settings, SettingsRepository } from "./settings.js";
import { HttpError } from "./portal/auth.js";

type CachedInteraction = ChatInputCommandInteraction<"cached"> | ButtonInteraction<"cached">
  | StringSelectMenuInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type ComponentInteraction = ButtonInteraction<"cached"> | StringSelectMenuInteraction<"cached">;

function contextFor(
  user: User,
  guild: Guild,
  bot: ClientUser,
  settings: Settings,
  isAdmin: boolean,
  prefixCommandsEnabled: boolean,
): PanelContext {
  return {
    viewerId: user.id,
    viewerName: user.globalName ?? user.username,
    guildId: guild.id,
    guildName: guild.name,
    memberCount: guild.memberCount,
    guildCreatedAt: guild.createdTimestamp,
    botAvatarUrl: bot.displayAvatarURL({ size: 256 }),
    isAdmin,
    prefixCommandsEnabled,
    settings,
  };
}

async function loadContext(
  interaction: CachedInteraction,
  settings: SettingsRepository,
  prefixEnabled: boolean,
): Promise<PanelContext> {
  return contextFor(
    interaction.user,
    interaction.guild,
    interaction.client.user,
    await settings.getForExecution(interaction.guildId),
    interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild),
    prefixEnabled,
  );
}

async function acknowledgePanel(interaction: ComponentInteraction): Promise<void> {
  if (interaction.message.flags.has(MessageFlags.Ephemeral)) {
    await interaction.deferUpdate();
  } else {
    // O primeiro clique em um painel aberto por mensagem inicia uma navegação privada.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }
}

async function reject(interaction: CachedInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function handleInteraction(
  interaction: Interaction,
  settings: SettingsRepository,
  prefixEnabled: boolean,
): Promise<void> {
  if (!interaction.isChatInputCommand() && !interaction.isButton()
    && !interaction.isStringSelectMenu() && !interaction.isModalSubmit()) return;
  if (interaction.isChatInputCommand() && interaction.commandName !== "ajuda") return;
  if (!interaction.isChatInputCommand() && !interaction.customId.startsWith("nimbo:")) return;

  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: "Abra a central do Nimbo dentro de um servidor.", flags: MessageFlags.Ephemeral });
    return;
  }

  if (interaction.isChatInputCommand()) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const context = await loadContext(interaction, settings, prefixEnabled);
    if (effectiveMode(context.settings.mode, prefixEnabled) === "PREFIX") {
      const components = context.isAdmin
        ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(customId(interaction.user.id, "admin"))
            .setStyle(ButtonStyle.Secondary)
            .setLabel("Configurar acesso"),
        )]
        : [];
      await interaction.editReply({
        content: `Neste servidor, abra a central com \`${context.settings.prefix}ajuda\`.`,
        components,
        allowedMentions: { parse: [] },
      });
      return;
    }
    await interaction.editReply(buildPanel("home", context));
    return;
  }

  const target = parseCustomId(interaction.customId);
  if (!target) {
    await reject(interaction, "Abra uma nova central com o comando ajuda do servidor.");
    return;
  }
  if (target.ownerId !== interaction.user.id) {
    await reject(interaction, "Abra sua própria central para usar os menus do Nimbo.");
    return;
  }
  if (requiresAdministration(target.action) && !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await reject(interaction, "A administração do Nimbo exige a permissão **Gerenciar servidor**.");
    return;
  }

  if (interaction.isButton() && target.action === "prefix") {
    if (!prefixEnabled) {
      await reject(interaction, "Os comandos por prefixo estão temporariamente indisponíveis.");
      return;
    }
    await interaction.showModal(prefixModal(interaction.user.id));
    return;
  }

  if (interaction.isModalSubmit()) {
    if (target.action !== "prefix-submit") {
      await reject(interaction, "Abra uma nova central com o comando ajuda do servidor.");
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const prefix = interaction.fields.getTextInputValue("prefix");
    if (!prefixEnabled || !isValidPrefix(prefix)) {
      await interaction.editReply({ content: "Use um prefixo de 1 a 12 caracteres, como !, ? ou nimbo!. Evite espaços, /, @, <, >, crases e barras invertidas." });
      return;
    }
    await settings.setPrefix(interaction.guildId, prefix);
    await interaction.editReply(buildPanel("admin", await loadContext(interaction, settings, prefixEnabled), "Prefixo salvo para este servidor."));
    return;
  }

  if (interaction.isStringSelectMenu() && target.action === "mode") {
    const mode = interaction.values[0];
    if (!mode || !isCommandMode(mode) || (!prefixEnabled && mode !== "SLASH")) {
      await reject(interaction, "Escolha uma forma de acesso disponível no menu.");
      return;
    }
    await acknowledgePanel(interaction);
    await settings.setMode(interaction.guildId, mode);
    await interaction.editReply(buildPanel("admin", await loadContext(interaction, settings, prefixEnabled), "Forma de acesso salva para este servidor."));
    return;
  }

  let page: PanelPage;
  if (interaction.isStringSelectMenu() && target.action === "client-page"
    && ["profile", "server", "guide"].includes(interaction.values[0] ?? "")) {
    page = interaction.values[0] as "profile" | "server" | "guide";
  } else if (interaction.isButton()
    && ["home", "clients", "profile", "server", "guide", "admin"].includes(target.action)) {
    page = target.action as PanelPage;
  } else {
    await reject(interaction, "Abra uma nova central com o comando ajuda do servidor.");
    return;
  }

  await acknowledgePanel(interaction);
  await interaction.editReply(buildPanel(page, await loadContext(interaction, settings, prefixEnabled)));
}

export async function handleMessage(
  message: Message,
  repository: SettingsRepository,
  prefixEnabled: boolean,
): Promise<void> {
  if (!prefixEnabled || !message.inGuild() || message.author.bot || message.webhookId
    || !message.content.trimEnd().toLowerCase().endsWith("ajuda")) return;

  const settings = await repository.getForExecution(message.guildId);
  if (!isPrefixHelp(message.content, settings)) return;

  const context = contextFor(
    message.author,
    message.guild,
    message.client.user,
    settings,
    message.member?.permissions.has(PermissionFlagsBits.ManageGuild) ?? false,
    prefixEnabled,
  );
  await message.reply(buildPanel("home", context));
}

export async function reportInteractionError(interaction: Interaction, error: unknown): Promise<void> {
  console.error("[Nimbo] Falha ao processar uma interação.", error instanceof Error ? error.message : "Erro desconhecido.");
  if (!interaction.isRepliable()) return;
  const content = error instanceof HttpError && error.status === 403 ? error.message : "O Nimbo encontrou um problema ao abrir este menu. Tente novamente em instantes.";
  try {
    if (interaction.deferred) {
      await interaction.editReply({ content, embeds: [], components: [] });
    } else if (interaction.replied) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    }
  } catch {
    console.error("[Nimbo] A interação expirou antes da resposta de erro.");
  }
}
