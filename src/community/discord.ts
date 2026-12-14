import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits as P,
  type Guild,
  type GuildMember,
  type Role,
  type TextChannel,
} from "discord.js";
import { createCanvas } from "@napi-rs/canvas";
import { must, type Config, type Rule } from "./config.js";
import type { CommunityRule } from "../generated/prisma/client.js";
export const noMentions = { parse: [] as never[], repliedUser: false };
export const has = (member: GuildMember, bit: bigint) =>
  member.permissions.has(bit);
export function moderator(member: GuildMember, c: Config) {
  return (
    has(member, P.Administrator) ||
    !c.has("PERMISSIONS") ||
    c.all("PERMISSIONS").some((r) => member.roles.cache.has(r.roleId!))
  );
}
export async function currentMember(guild: Guild, id: string) {
  return guild.members.fetch({ user: id, force: true }).catch(() => null);
}
export function channel(guild: Guild, id: string) {
  const target = guild.channels.cache.get(id);
  must(
    target?.type === ChannelType.GuildText &&
      target.guildId === guild.id &&
      target.viewable,
    "Canal de texto indisponível nesta comunidade.",
  );
  return target;
}
export function safeRole(role: Role | undefined) {
  return (
    !!role &&
    role.editable &&
    !role.managed &&
    role.id !== role.guild.id &&
    !role.permissions.any([
      P.Administrator,
      P.ManageGuild,
      P.ManageRoles,
      P.ManageChannels,
      P.ManageWebhooks,
      P.ManageMessages,
      P.ManageThreads,
      P.BanMembers,
      P.KickMembers,
      P.ModerateMembers,
      P.MentionEveryone,
      P.ViewAuditLog,
      P.ManageGuildExpressions,
      P.ManageEvents,
      P.MoveMembers,
      P.MuteMembers,
      P.DeafenMembers,
      P.ManageNicknames,
    ])
  );
}
export async function grant(member: GuildMember, id: string, remove = false) {
  const role =
    (await member.guild.roles.fetch(id, { force: true })) ?? undefined;
  must(safeRole(role), "Este cargo não pode ser atribuído pelo Nimbo.");
  if (remove) await member.roles.remove(id, "Nimbo • Remover cargo");
  else await member.roles.add(id, "Nimbo • Regra da comunidade");
}
export function buttons(items: [string, string, ButtonStyle?][]) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    items.map(([id, label, style]) =>
      new ButtonBuilder()
        .setCustomId("community:" + id)
        .setLabel(label.slice(0, 80))
        .setStyle(style ?? ButtonStyle.Primary),
    ),
  );
}
export function render(text: string, guild: Guild, name = "", extra = "") {
  return text
    .replaceAll("{membro}", () => name)
    .replaceAll("{servidor}", () => guild.name)
    .replaceAll("{total}", String(guild.memberCount))
    .replaceAll("{conteudo}", () => extra)
    .slice(0, 1800);
}
export function color(c: Config) {
  return c.one("THEME")?.trigger ?? "#18bed0";
}
export function card(
  c: Config,
  title: string,
  name: string,
  subtitle: string,
  progress?: number,
) {
  const ctx = createCanvas(840, 300).getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 840, 300);
  gradient.addColorStop(0, "#101c35");
  gradient.addColorStop(1, "#213c59");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 840, 300);
  ctx.fillStyle = color(c);
  ctx.fillRect(0, 0, 11, 300);
  ctx.font = "bold 24px sans-serif";
  ctx.fillText(title, 48, 62, 560);
  if (!c.has("BRANDLESS")) ctx.fillText("nimbo.", 700, 62);
  ctx.fillStyle = "white";
  ctx.font = "bold 46px sans-serif";
  ctx.fillText(name, 48, 145, 745);
  ctx.font = "24px sans-serif";
  ctx.fillText(subtitle, 48, 205, 740);
  if (progress !== undefined) {
    ctx.fillStyle = "#395574";
    ctx.fillRect(48, 245, 744, 12);
    ctx.fillStyle = color(c);
    ctx.fillRect(48, 245, 744 * Math.min(1, Math.max(0, progress)), 12);
  }
  return { attachment: ctx.canvas.toBuffer("image/png"), name: "nimbo.png" };
}
export function embed(c: Config, title: string, body: string) {
  const e = new EmbedBuilder()
    .setColor(parseInt(color(c).slice(1), 16))
    .setTitle(title)
    .setDescription(body);
  if (!c.has("BRANDLESS")) e.setFooter({ text: "Nimbo" });
  return e;
}
export async function resources(guild: Guild, id: string) {
  const actor = await currentMember(guild, id);
  must(
    actor && has(actor, P.ManageGuild),
    "Revalide o acesso pelo Discord.",
    403,
  );
  const admin = has(actor, P.Administrator);
  const channels = guild.channels.cache
    .filter(
      (ch) =>
        ch.type === ChannelType.GuildText &&
        ch.viewable &&
        ch.permissionsFor(actor).has([P.ViewChannel, P.SendMessages]),
    )
    .map((ch) => ({ id: ch.id, name: ch.name }));
  const roles = guild.roles.cache
    .filter((role) => role.id !== guild.id && !role.managed)
    .map((role) => ({ id: role.id, name: role.name, safe: safeRole(role) }));
  return { admin, channels, roles };
}
export type Resources = Awaited<ReturnType<typeof resources>>;
export function validateResources(
  r: Pick<CommunityRule, "featureCode" | "channelId" | "roleId">,
  access: Resources,
) {
  must(
    access.admin,
    "A alteração das automações requer Administrador no Discord.",
    403,
  );
  if (r.channelId)
    must(
      access.channels.some((ch) => ch.id === r.channelId),
      "Escolha um canal acessível.",
    );
  if (r.roleId)
    must(
      access.roles.some(
        (role) =>
          role.id === r.roleId &&
          (![
            "AUTO_ROLE",
            "VERIFY",
            "ROLE_PANEL",
            "TEMP_ROLE",
            "ROLE_CONDITION",
            "BUY_ROLE",
            "LEVEL_ROLE",
          ].includes(r.featureCode) ||
            role.safe),
      ),
      "Escolha um cargo sem privilégios e abaixo do Nimbo.",
    );
}
export async function publish(target: TextChannel, c: Config, r: Rule) {
  const id = r.id;
  if (r.featureCode === "EMBED")
    return target.send({
      embeds: [embed(c, r.label!, r.body!)],
      allowedMentions: noMentions,
    });
  const pair: Record<string, [string, string][]> = {
    VERIFY: [["role:" + id, "Confirmar participação"]],
    ROLE_PANEL: [["role:" + id, "Entrar ou sair do cargo"]],
    TICKET: [["open:" + id, "Abrir ticket"]],
    POLL: [
      ["yes:" + id, "Sim"],
      ["no:" + id, "Não"],
    ],
    GIVEAWAY: [["join:" + id, "Participar"]],
  };
  const content =
    (r.label ?? "Verificação de membros") +
    (r.featureCode === "VERIFY" && c.has("VERIFY_TEXT")
      ? "\nFrase de confirmação • " + c.one("VERIFY_TEXT")!.label
      : "") +
    (r.endsAt
      ? " • Até <t:" + Math.floor(r.endsAt.getTime() / 1000) + ":f>"
      : "");
  return target.send({
    content,
    components: [buttons(pair[r.featureCode]!)],
    allowedMentions: noMentions,
  });
}
