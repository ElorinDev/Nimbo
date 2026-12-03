import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
} from "discord.js";
import { effectiveMode } from "./settings.js";
import type { CommandMode, Settings } from "./settings.js";

const actions = [
  "home", "clients", "client-page", "profile", "server", "guide",
  "admin", "mode", "prefix", "prefix-submit",
] as const;

export type PanelAction = typeof actions[number];
export type PanelPage = "home" | "clients" | "profile" | "server" | "guide" | "admin";

export interface PanelContext {
  viewerId: string;
  viewerName: string;
  guildId: string;
  guildName: string;
  memberCount: number;
  guildCreatedAt: number;
  botAvatarUrl: string;
  isAdmin: boolean;
  prefixCommandsEnabled: boolean;
  settings: Settings;
}

export interface PanelPayload {
  embeds: EmbedBuilder[];
  components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>>;
  allowedMentions: { parse: [] };
}

const modeLabels: Record<CommandMode, string> = {
  SLASH: "Comando de barra",
  PREFIX: "Prefixo personalizado",
  BOTH: "Barra e prefixo",
};

export function customId(ownerId: string, action: PanelAction): string {
  return `nimbo:${ownerId}:${action}`;
}

export function parseCustomId(value: string): { ownerId: string; action: PanelAction } | undefined {
  const [namespace, ownerId, rawAction, ...extra] = value.split(":");
  const action = actions.find((item) => item === rawAction);
  if (namespace !== "nimbo" || !ownerId || !/^\d{17,20}$/u.test(ownerId) || !action || extra.length) {
    return undefined;
  }
  return { ownerId, action };
}

export function requiresAdministration(action: PanelAction): boolean {
  return ["admin", "mode", "prefix", "prefix-submit"].includes(action);
}

export function availableCommands(settings: Settings, prefixEnabled: boolean): string {
  const mode = effectiveMode(settings.mode, prefixEnabled);
  const commands = [];
  if (mode !== "PREFIX") commands.push("`/ajuda`");
  if (mode !== "SLASH") commands.push(`\`${settings.prefix}ajuda\``);
  return commands.join(" ou ");
}

function button(context: PanelContext, action: PanelAction, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(customId(context.viewerId, action))
    .setLabel(label)
    .setStyle(style);
}

function baseEmbed(context: PanelContext, title: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x36cfee)
    .setAuthor({ name: "Nimbo", iconURL: context.botAvatarUrl })
    .setTitle(title)
    .setFooter({ text: `Nimbo • ${context.guildName}` });
}

function clientMenu(context: PanelContext, selected?: string): ActionRowBuilder<StringSelectMenuBuilder> {
  const options = [
    { label: "Meu acesso", description: "Consulte seu acesso aos menus do Nimbo.", value: "profile", emoji: "👤" },
    { label: "Servidor", description: "Veja as informações desta comunidade.", value: "server", emoji: "🏠" },
    { label: "Como usar", description: "Consulte como abrir e navegar pela central.", value: "guide", emoji: "💡" },
  ];
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId(context.viewerId, "client-page"))
      .setPlaceholder("Escolha uma opção do menu de clientes")
      .addOptions(options.map((option) => ({ ...option, default: option.value === selected }))),
  );
}

export function buildPanel(page: PanelPage, context: PanelContext, notice?: string): PanelPayload {
  const commands = availableCommands(context.settings, context.prefixCommandsEnabled);
  const homeButton = button(context, "home", "Início");
  let embed: EmbedBuilder;
  const components: PanelPayload["components"] = [];

  switch (page) {
    case "home": {
      embed = baseEmbed(context, "Central do Nimbo")
        .setThumbnail(context.botAvatarUrl)
        .setDescription(`Olá, **${escapeMarkdown(context.viewerName)}**.\nEscolha uma área para acessar os menus do seu servidor.`)
        .addFields(
          { name: "Servidor", value: escapeMarkdown(context.guildName), inline: true },
          { name: "Abrir a central", value: commands, inline: true },
        );
      const navigation = new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(context, "clients", "Clientes", ButtonStyle.Primary).setEmoji("👤"),
      );
      if (context.isAdmin) {
        navigation.addComponents(button(context, "admin", "Administração").setEmoji("⚙️"));
      }
      components.push(navigation);
      break;
    }
    case "admin": {
      if (!context.isAdmin) throw new Error("O menu de administração exige Gerenciar servidor.");
      const mode = effectiveMode(context.settings.mode, context.prefixCommandsEnabled);
      embed = baseEmbed(context, "Administração • Comandos")
        .setDescription(notice ?? "Escolha como os membros deste servidor abrem a central do Nimbo.")
        .addFields(
          { name: "Forma de acesso", value: modeLabels[mode], inline: true },
          { name: "Prefixo configurado", value: `\`${context.settings.prefix}\``, inline: true },
          { name: "Comando disponível", value: commands },
        );
      if (!context.prefixCommandsEnabled) {
        embed.addFields({ name: "Disponibilidade", value: "Os comandos por prefixo estão temporariamente indisponíveis." });
      }
      const modeOptions = [
        { label: "Somente /ajuda", description: "Abrir a central com o comando de barra.", value: "SLASH" },
        { label: "Somente prefixo", description: `Abrir a central com ${context.settings.prefix}ajuda.`, value: "PREFIX" },
        { label: "Barra e prefixo", description: "Permitir as duas formas de acesso.", value: "BOTH" },
      ];
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(customId(context.viewerId, "mode"))
          .setPlaceholder("Como os membros chamam o Nimbo?")
          .addOptions(modeOptions
            .filter((option) => context.prefixCommandsEnabled || option.value === "SLASH")
            .map((option) => ({ ...option, default: option.value === mode }))),
      ));
      components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        button(context, "prefix", "Alterar prefixo", ButtonStyle.Primary)
          .setDisabled(!context.prefixCommandsEnabled),
        homeButton,
      ));
      break;
    }
    case "clients":
      embed = baseEmbed(context, "Menu de clientes")
        .setDescription("Consulte seu acesso, as informações do servidor e as instruções de uso.");
      components.push(clientMenu(context));
      break;
    case "profile":
      embed = baseEmbed(context, "Clientes • Meu acesso")
        .addFields(
          { name: "Conta", value: escapeMarkdown(context.viewerName), inline: true },
          { name: "Acesso", value: context.isAdmin ? "Clientes e Administração" : "Clientes", inline: true },
          { name: "Servidor", value: escapeMarkdown(context.guildName) },
        );
      components.push(clientMenu(context, "profile"));
      break;
    case "server":
      embed = baseEmbed(context, "Clientes • Servidor")
        .addFields(
          { name: "Nome", value: escapeMarkdown(context.guildName) },
          { name: "Membros", value: context.memberCount.toLocaleString("pt-BR"), inline: true },
          { name: "Criado em", value: `<t:${Math.floor(context.guildCreatedAt / 1000)}:D>`, inline: true },
          { name: "ID do servidor", value: `\`${context.guildId}\`` },
        );
      components.push(clientMenu(context, "server"));
      break;
    case "guide":
      embed = baseEmbed(context, "Clientes • Como usar")
        .setDescription(`Abra a central com ${commands}.\n\nUse os botões para escolher uma área e o menu para navegar entre as opções.`)
        .addFields({ name: "Configuração do servidor", value: "Membros com a permissão **Gerenciar servidor** podem escolher a forma de acesso e personalizar o prefixo no menu Administração." });
      components.push(clientMenu(context, "guide"));
      break;
  }

  if (["clients", "profile", "server", "guide"].includes(page)) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(homeButton));
  }
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

export function prefixModal(ownerId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId(ownerId, "prefix-submit"))
    .setTitle("Personalizar prefixo")
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("prefix")
        .setLabel("Prefixo do comando ajuda (um caractere)")
        .setPlaceholder("!, ? ou @")
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(2)
        .setRequired(true),
    ));
}
