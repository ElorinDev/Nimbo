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
import type { GuildEntitlement } from "./portal/contracts.js";

const actions = [
  "home",
  "clients",
  "client-page",
  "category",
  "profile",
  "server",
  "plan",
  "guide",
  "admin",
  "mode",
  "prefix",
  "prefix-submit",
] as const;
export type PanelAction = (typeof actions)[number];
export type PanelPage =
  "home" | "clients" | "profile" | "server" | "plan" | "guide" | "admin";
export interface PanelContext {
  viewerId: string;
  viewerName: string;
  guildId: string;
  guildName: string;
  memberCount: number;
  guildCreatedAt: number;
  botAvatarUrl: string;
  /** Gerenciar servidor no Discord, independente da administração global do portal. */
  isAdmin: boolean;
  prefixCommandsEnabled: boolean;
  settings: Settings;
  entitlement: GuildEntitlement;
  commands?: readonly string[];
  portalUrl: string | null;
}
export interface PanelPayload {
  embeds: EmbedBuilder[];
  components: Array<
    ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
  >;
  allowedMentions: { parse: [] };
}
const modeLabels: Record<CommandMode, string> = {
  SLASH: "Comando de barra",
  PREFIX: "Prefixo personalizado",
  BOTH: "Barra e prefixo",
};
const categories = [
  {
    value: "profile",
    label: "Meu acesso",
    emoji: "👤",
    description: "Sua identidade e permissões neste servidor.",
  },
  {
    value: "server",
    label: "Servidor",
    emoji: "🏠",
    description: "Informações da comunidade atual.",
  },
  {
    value: "admin",
    label: "Configurar servidor",
    emoji: "⚙️",
    description: "Forma de acesso e prefixo dos comandos.",
  },
  {
    value: "plan",
    label: "Plano e recursos",
    emoji: "💎",
    description: "Plano vigente e funções liberadas neste servidor.",
  },
  {
    value: "guide",
    label: "Como usar",
    emoji: "📖",
    description: "Instruções, exemplos e acesso ao painel web.",
  },
] as const;

export function customId(ownerId: string, action: PanelAction): string {
  return `nimbo:${ownerId}:${action}`;
}
export function parseCustomId(
  value: string,
): { ownerId: string; action: PanelAction } | undefined {
  const [namespace, ownerId, rawAction, ...extra] = value.split(":");
  const action = actions.find((item) => item === rawAction);
  if (
    namespace !== "nimbo" ||
    !ownerId ||
    !/^\d{17,20}$/u.test(ownerId) ||
    !action ||
    extra.length
  )
    return undefined;
  return { ownerId, action };
}
export function requiresAdministration(action: PanelAction): boolean {
  return ["admin", "mode", "prefix", "prefix-submit"].includes(action);
}
export function availableCommands(
  settings: Settings,
  prefixEnabled: boolean,
): string {
  const mode = effectiveMode(settings.mode, prefixEnabled),
    commands: string[] = [];
  if (mode !== "PREFIX") commands.push("`/ajuda`");
  if (mode !== "SLASH") commands.push(`\`${settings.prefix}ajuda\``);
  return commands.join(" ou ");
}
export function clientPortalUrl(origin: string): string | null {
  try {
    const base = new URL(origin);
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password
    )
      return null;
    const url = new URL("/clientes", base.origin).href;
    return url.length <= 512 ? url : null;
  } catch {
    return null;
  }
}
function button(
  context: PanelContext,
  action: PanelAction,
  label: string,
  style = ButtonStyle.Secondary,
) {
  return new ButtonBuilder()
    .setCustomId(customId(context.viewerId, action))
    .setLabel(label)
    .setStyle(style);
}
function baseEmbed(context: PanelContext, title: string) {
  return new EmbedBuilder()
    .setColor(0x36cfee)
    .setAuthor({ name: "Nimbo", iconURL: context.botAvatarUrl })
    .setTitle(title)
    .setFooter({
      text: `Nimbo • ${context.guildName.slice(0, 100)} • Central pessoal`,
    });
}
function visibleCategories(context: PanelContext) {
  return categories.filter(
    (category) => category.value !== "admin" || context.isAdmin,
  );
}
function categoryMenu(context: PanelContext, page: PanelPage) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId(context.viewerId, "category"))
      .setPlaceholder("Escolha uma categoria")
      .addOptions(
        visibleCategories(context).map((category) => ({
          ...category,
          default: category.value === page,
        })),
      ),
  );
}
function usage(
  embed: EmbedBuilder,
  context: PanelContext,
  label: string,
  manager = false,
) {
  embed.addFields(
    {
      name: "Como usar",
      value: `${availableCommands(context.settings, context.prefixCommandsEnabled && context.entitlement.features.includes("CUSTOM_PREFIX"))} → **${label}**`,
    },
    {
      name: "Permissão necessária",
      value: manager
        ? "Gerenciar servidor ou Administrador no Discord."
        : "Qualquer membro deste servidor.",
      inline: true,
    },
    {
      name: "Disponível em",
      value: manager
        ? "Free e Premium; prefixo conforme os recursos do plano."
        : "Free e Premium",
      inline: true,
    },
  );
}
function portalNotice(context: PanelContext) {
  if (!context.portalUrl)
    return "O painel web está temporariamente indisponível.";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(context.portalUrl).hostname,
  );
  return (
    "Entre pelo Discord para acessar os servidores que você pode gerenciar." +
    (local
      ? "\nO painel está em um endereço local, acessível no computador que executa o Nimbo."
      : "")
  );
}

export function buildPanel(
  page: PanelPage,
  context: PanelContext,
  notice?: string,
): PanelPayload {
  // Mantém a navegação de mensagens antigas já publicadas pelo bot.
  if (page === "clients") page = "home";
  const prefixAllowed =
    context.prefixCommandsEnabled &&
    context.entitlement.features.includes("CUSTOM_PREFIX");
  const commands = availableCommands(context.settings, prefixAllowed);
  const planName = escapeMarkdown(context.entitlement.planName);
  let embed: EmbedBuilder;
  const components: PanelPayload["components"] = [];
  switch (page) {
    case "home":
      embed = baseEmbed(context, "Central de ajuda")
        .setThumbnail(context.botAvatarUrl)
        .setDescription(
          `Olá, **${escapeMarkdown(context.viewerName)}**!\nConheça as funções do Nimbo e escolha uma categoria para começar.`,
        )
        .addFields(
          {
            name: "Servidor atual",
            value: escapeMarkdown(context.guildName),
            inline: true,
          },
          {
            name: "Plano do servidor",
            value: `${context.entitlement.premium ? "💎" : "☁️"} ${planName}`,
            inline: true,
          },
          { name: "Como chamar", value: commands, inline: true },
          ...(context.commands?.length
            ? [
                {
                  name: "Comandos do plano • sujeitos às permissões e regras do servidor",
                  value: context.commands
                    .map(
                      (name) =>
                        "`" +
                        (effectiveMode(context.settings.mode, prefixAllowed) ===
                        "PREFIX"
                          ? context.settings.prefix
                          : "/") +
                        name +
                        "`",
                    )
                    .join(" "),
                },
              ]
            : []),
          {
            name: "Funções disponíveis",
            value: visibleCategories(context)
              .map(
                (category) =>
                  `**${category.emoji} ${category.label}** — ${category.description}`,
              )
              .join("\n\n"),
          },
          {
            name: "Sua central",
            value:
              "Meu acesso considera apenas sua conta. As informações e os recursos pertencem ao servidor em que você abriu a ajuda.",
          },
        );
      break;
    case "profile":
      embed = baseEmbed(context, "Meu acesso")
        .setDescription(
          "Sua identidade no Discord e suas permissões nesta comunidade.",
        )
        .addFields(
          {
            name: "Sua conta",
            value: escapeMarkdown(context.viewerName),
            inline: true,
          },
          {
            name: "Seu ID no Discord",
            value: `\`${context.viewerId}\``,
            inline: true,
          },
          {
            name: "Neste servidor",
            value: context.isAdmin
              ? "Você pode consultar as funções e configurar este servidor."
              : "Você pode consultar as funções e informações disponíveis.",
          },
          {
            name: "Servidor atual",
            value: `${escapeMarkdown(context.guildName)}\n\`${context.guildId}\``,
          },
        );
      usage(embed, context, "Meu acesso");
      break;
    case "server":
      embed = baseEmbed(context, "Servidor")
        .setDescription(
          "Informações da comunidade em que você executou o comando.",
        )
        .addFields(
          { name: "Nome", value: escapeMarkdown(context.guildName) },
          {
            name: "Membros",
            value: context.memberCount.toLocaleString("pt-BR"),
            inline: true,
          },
          {
            name: "Criado em",
            value: `<t:${Math.floor(context.guildCreatedAt / 1000)}:D>`,
            inline: true,
          },
          { name: "ID do servidor", value: `\`${context.guildId}\`` },
          { name: "Plano vigente", value: planName, inline: true },
        );
      usage(embed, context, "Servidor");
      break;
    case "plan": {
      const formats = [
        ["ACTIVITY_EXPORT", "JSON"],
        ["ACTIVITY_CSV", "CSV"],
      ] as const;
      const exports = formats
        .filter(([code]) => context.entitlement.features.includes(code))
        .map(
          ([code, format]) =>
            `${format} até ${(context.entitlement.limits[code] ?? 1000).toLocaleString("pt-BR")} eventos`,
        );
      embed = baseEmbed(context, "Plano e recursos")
        .setDescription(
          "O plano pertence a este servidor e define os recursos disponíveis para sua comunidade.",
        )
        .addFields(
          {
            name: "Plano vigente",
            value: `${context.entitlement.premium ? "💎 Premium" : "☁️ Free"} • ${planName}`,
            inline: true,
          },
          {
            name: "Servidor",
            value: escapeMarkdown(context.guildName),
            inline: true,
          },
          {
            name: "Ajuda e informações",
            value: "Disponíveis nesta central para os membros do servidor.",
          },
          {
            name: "Painel do cliente",
            value:
              "Responsáveis autorizados podem gerenciar o servidor pelo portal.",
          },
          {
            name: "Prefixo personalizado",
            value: prefixAllowed
              ? `Disponível. Exemplo: \`${context.settings.prefix}ajuda\`. Quem gerencia o servidor pode configurar o acesso.`
              : context.entitlement.features.includes("CUSTOM_PREFIX")
                ? "Incluído no plano; temporariamente indisponível na conexão atual do bot."
                : "Não incluído no plano atual. Consulte os planos no painel do cliente.",
          },
          {
            name: "Exportação de histórico",
            value: exports.length
              ? `Disponível no portal para responsáveis autorizados. ${exports.join(" • ")}.`
              : "Não incluída no plano atual. Consulte os recursos oferecidos no painel do cliente.",
          },
        );
      if (context.entitlement.premium && context.entitlement.paidUntil)
        embed.addFields({
          name: "Período pago até",
          value: `<t:${Math.floor(new Date(context.entitlement.paidUntil).getTime() / 1000)}:D>`,
        });
      usage(embed, context, "Plano e recursos");
      break;
    }
    case "guide":
      embed = baseEmbed(context, "Como usar")
        .setDescription(
          "Uma central, todas as funções disponíveis. Você navega sem precisar decorar outros comandos.",
        )
        .addFields(
          {
            name: "1. Abra a ajuda",
            value: `Use ${commands} neste servidor. Pela barra, a central é privada. Pelo prefixo, clique em **Abrir minha ajuda** para iniciar a navegação privada.`,
          },
          {
            name: "2. Escolha uma categoria",
            value:
              "Use o menu para consultar seu acesso, o servidor e os recursos. Configurar servidor aparece para quem tem permissão de gerenciamento.",
          },
          { name: "3. Use o painel web", value: portalNotice(context) },
          {
            name: "Permissões e planos",
            value:
              "Cada função explica seu uso e suas permissões. Os recursos acompanham o plano deste servidor. A administração global do Nimbo fica no portal.",
          },
        );
      usage(embed, context, "Como usar");
      break;
    case "admin": {
      if (!context.isAdmin)
        throw new Error("Configurar este servidor exige Gerenciar servidor.");
      embed = baseEmbed(context, "Configurar servidor")
        .setDescription(
          notice ?? "Escolha como os membros usam os comandos do Nimbo.",
        )
        .addFields(
          {
            name: "Servidor",
            value: escapeMarkdown(context.guildName),
            inline: true,
          },
          {
            name: "Forma de acesso",
            value:
              modeLabels[effectiveMode(context.settings.mode, prefixAllowed)],
            inline: true,
          },
          {
            name: "Prefixo configurado",
            value: `\`${context.settings.prefix}\``,
            inline: true,
          },
          { name: "Exemplo de uso", value: commands },
        );
      if (!prefixAllowed)
        embed.addFields({
          name: "Disponibilidade do prefixo",
          value: context.entitlement.features.includes("CUSTOM_PREFIX")
            ? "Temporariamente indisponível na conexão atual. O acesso por barra continua disponível."
            : "O plano atual não inclui prefixo personalizado. O acesso por barra continua disponível.",
        });
      usage(embed, context, "Configurar servidor", true);
      components.push(
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(customId(context.viewerId, "mode"))
            .setPlaceholder("Como os membros chamam o Nimbo?")
            .addOptions(
              [
                {
                  label: "Somente barra",
                  description: "Abrir a central pelo comando de barra.",
                  value: "SLASH",
                },
                ...(prefixAllowed
                  ? [
                      {
                        label: "Somente prefixo",
                        description: `Abrir com ${context.settings.prefix}ajuda.`,
                        value: "PREFIX",
                      },
                      {
                        label: "Barra e prefixo",
                        description: "Permitir as duas formas de acesso.",
                        value: "BOTH",
                      },
                    ]
                  : []),
              ].map((option) => ({
                ...option,
                default:
                  option.value ===
                  effectiveMode(context.settings.mode, prefixAllowed),
              })),
            ),
        ),
      );
      break;
    }
  }
  components.push(categoryMenu(context, page));
  const navigation = new ActionRowBuilder<ButtonBuilder>();
  if (page === "admin")
    navigation.addComponents(
      button(
        context,
        "prefix",
        "Alterar prefixo",
        ButtonStyle.Primary,
      ).setDisabled(!prefixAllowed),
    );
  if (page === "home")
    navigation.addComponents(
      new ButtonBuilder()
        .setLabel("Funções da comunidade")
        .setStyle(ButtonStyle.Primary)
        .setCustomId("community:menu:" + context.viewerId),
    );
  if (page !== "home")
    navigation.addComponents(button(context, "home", "Início"));
  if (context.portalUrl)
    navigation.addComponents(
      new ButtonBuilder()
        .setLabel("Abrir painel web")
        .setStyle(ButtonStyle.Link)
        .setURL(context.portalUrl),
    );
  if (navigation.components.length) components.push(navigation);
  if (
    page === "home" &&
    context.portalUrl &&
    ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(context.portalUrl).hostname,
    )
  )
    embed.addFields({
      name: "Painel em ambiente local",
      value:
        "O botão do painel abre um endereço local, disponível no computador que executa o Nimbo.",
    });
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

export function buildHelpInvitation(viewerId: string): PanelPayload {
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(0x36cfee)
        .setTitle("Nimbo • Central de ajuda")
        .setDescription(
          "Clique no botão para consultar as funções do bot em uma central privada.",
        ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(customId(viewerId, "home"))
          .setLabel("Abrir minha ajuda")
          .setStyle(ButtonStyle.Primary),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}
export function prefixModal(ownerId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId(ownerId, "prefix-submit"))
    .setTitle("Personalizar prefixo")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("prefix")
          .setLabel("Prefixo dos comandos (um caractere)")
          .setPlaceholder("!, ? ou @")
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(2)
          .setRequired(true),
      ),
    );
}
