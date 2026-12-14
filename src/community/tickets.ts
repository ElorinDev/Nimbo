import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits as P,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  buttons,
  noMentions,
  channel,
  currentMember,
  has,
  moderator,
} from "./discord.js";
import { must, config, day, snow, type Config, type Rule } from "./config.js";
type Click =
  | ChatInputCommandInteraction<"cached">
  | ButtonInteraction<"cached">
  | StringSelectMenuInteraction<"cached">
  | ModalSubmitInteraction<"cached">;
export function modal(
  id: string,
  title: string,
  question: string,
  paragraph = false,
) {
  return new ModalBuilder()
    .setTitle(title.slice(0, 45))
    .setCustomId("community:" + id)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("input")
          .setLabel(question.slice(0, 45))
          .setRequired(true)
          .setStyle(paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
          .setMaxLength(paragraph ? 1300 : 140),
      ),
    );
}
export function menu(
  id: string,
  placeholder: string,
  rows: { label: string; value: string }[],
) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("community:" + id)
      .setPlaceholder(placeholder)
      .addOptions(rows.slice(0, 25)),
  );
}
function openNow(c: Config) {
  const hours = c.one("HOURS")?.trigger;
  if (!hours) return;
  const [first, last] = hours.split("-").map(Number) as [number, number];
  const h = (new Date().getUTCHours() + 21) % 24;
  must(
    first < last ? h >= first && h < last : h >= first || h < last,
    "Atendimento disponível das " + first + "h às " + last + "h de Brasília.",
  );
}
export async function tickets(
  i: Click,
  db: PrismaClient,
  c: Config,
  action: string,
  key: string,
  extra: string,
  direct = false,
) {
  const source = direct ? "direct:" : "";
  const guildId = i.guildId,
    discordId = i.user.id;
  const staff = has(i.member, P.ManageThreads) && moderator(i.member, c);
  const panel = c.all("TICKET").find((row) => row.id === key);
  if (["open", "categories", "category", "submit"].includes(action)) {
    must(panel && c.limit("OPEN_LIMIT"), "Painel indisponível.");
    must(panel.channelId === i.channelId, "Canal do painel inválido.", 403);
    if (action === "open" && !direct)
      must(
        i.isButton() && panel.runtime?.messageId === i.message.id,
        "Painel de atendimento inválido.",
        403,
      );
    openNow(c);
    const categories = c.all("CATEGORY");
    const selected = i.isStringSelectMenu() ? i.values[0] : extra;
    if ((action === "open" || action === "categories") && categories.length) {
      const page = action === "open" ? 0 : Number(extra),
        start = page * 25;
      must(
        Number.isSafeInteger(page) && page >= 0 && categories[start],
        "Página indisponível.",
      );
      const components: (
        ReturnType<typeof menu> | ReturnType<typeof buttons>
      )[] = [
        menu(
          source + "category:" + key,
          "Escolha uma categoria",
          categories
            .slice(start, start + 25)
            .map((row) => ({ label: row.label!, value: row.id })),
        ),
      ];
      if (categories.length > 25)
        components.push(
          buttons([
            [
              source +
                "categories:" +
                key +
                ":" +
                (start + 25 < categories.length ? page + 1 : 0),
              start + 25 < categories.length
                ? "Próxima página"
                : "Voltar ao início",
            ],
          ]),
        );
      if (action === "categories" && i.isButton())
        await i.update({ components });
      else await i.reply({ flags: MessageFlags.Ephemeral, components });
      return;
    }
    const category = categories.find((row) => row.id === selected);
    must(!categories.length || category, "Escolha uma categoria disponível.");
    const name = category?.label ?? "Geral";
    if (!i.isModalSubmit()) {
      const question =
        c.all("TICKET_FORM").find((row) => row.label === name)?.body ??
        "Como podemos ajudar?";
      await i.showModal(
        modal(
          source + "submit:" + key + ":" + (category?.id ?? "general"),
          name,
          question,
          true,
        ),
      );
      return;
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const body = i.fields.getTextInputValue("input").trim();
    must(body && body.length <= 1300, "Informe o pedido.");
    const parent = channel(i.guild, panel.channelId!);
    must(
      parent.permissionsFor(i.member).has(P.ViewChannel),
      "Sem acesso ao canal.",
      403,
    );
    const ticket = await db.$transaction(
      async (tx) => {
        const active = await config(tx, guildId);
        must(
          active.all("TICKET").some((r) => r.id === key),
          "Painel desativado.",
        );
        const where = { guildId, closedAt: null };
        must(
          (await tx.guildTicket.count({ where })) < active.limit("OPEN_LIMIT"),
          "Limite de tickets atingido.",
        );
        must(
          !(await tx.guildTicket.findFirst({
            where: { ...where, discordId, category: name },
          })),
          "Você já possui um ticket nesta categoria.",
        );
        return tx.guildTicket.create({
          data: { guildId, discordId, category: name },
        });
      },
      { isolationLevel: "Serializable" },
    );
    let thread;
    try {
      thread = await parent.threads.create({
        name: "Atendimento • " + ticket.id.slice(-8),
        type: ChannelType.PrivateThread,
        invitable: false,
      });
      await thread.members.add(discordId);
      const entry = await thread.send({
        content: name + " • <@" + discordId + ">\n" + body,
        allowedMentions: noMentions,
        components: [
          buttons([
            ...(c.has("CLAIM")
              ? [["claim:" + ticket.id, "Assumir"] as [string, string]]
              : []),
            ...(c.has("TRANSFER")
              ? [["handoff:" + ticket.id, "Transferir"] as [string, string]]
              : []),
            ["close:" + ticket.id, "Encerrar"],
          ]),
        ],
      });
      await db.guildTicket.update({
        where: { id: ticket.id },
        data: {
          threadId: thread.id,
          messages: { create: { id: entry.id, discordId, body } },
        },
      });
    } catch (e) {
      await thread?.setArchived(true).catch(() => {});
      await db.guildTicket.update({
        where: { id: ticket.id },
        data: { closedAt: new Date() },
      });
      throw e;
    }
    await i.editReply("Ticket aberto em <#" + thread.id + ">.");
    return;
  }
  const t = await db.guildTicket.findFirst({ where: { guildId, id: key } });
  must(
    t && t.threadId === i.channelId && i.channel?.isThread(),
    "Ticket indisponível.",
  );
  const owner = t.discordId === discordId;
  must(owner || staff, "Sem acesso ao atendimento.", 403);
  if (action === "handoff" && !i.isModalSubmit()) {
    must(
      staff && c.has("TRANSFER") && !t.closedAt,
      "Sem acesso à transferência.",
      403,
    );
    await i.showModal(
      modal("handoff:" + key, "Transferir ticket", "ID do novo atendente"),
    );
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  if (action === "rate") {
    must(
      owner && c.has("RATING") && t.closedAt && /^[1-5]$/.test(extra),
      "Avaliação indisponível.",
    );
    const changed = await db.guildTicket.updateMany({
      where: { id: key, rating: null },
      data: { rating: Number(extra) },
    });
    must(changed.count, "Avaliação registrada anteriormente.");
    await i.editReply("Avaliação registrada.");
    return;
  }
  if (action === "transcript") {
    must(
      c.has("TRANSCRIPT") &&
        t.createdAt.getTime() >= Date.now() - c.limit("TICKET_DAYS") * day,
      "Histórico fora da janela deste plano.",
    );
    const messages = await db.guildTicketMessage.findMany({
      where: { ticketId: key },
      orderBy: { createdAt: "asc" },
    });
    const header = c.has("TRANSCRIPT_DETAIL")
      ? [
          "Atendimento " + t.id,
          t.category,
          t.createdAt.toISOString(),
          "Responsável • " + (t.assigneeId ?? "Não atribuído"),
          "",
          "",
        ].join("\n")
      : "";
    const text =
      header +
      messages
        .map(
          (m) =>
            m.createdAt.toISOString() + " • " + m.discordId + "\n" + m.body,
        )
        .join("\n\n");
    must(
      Buffer.byteLength(text) < 8_000_000,
      "Transcrição maior que o limite de envio.",
    );
    await i.editReply({
      files: [{ name: "atendimento.txt", attachment: Buffer.from(text) }],
    });
    return;
  }
  must(!t.closedAt, "Ticket encerrado.");
  if (action === "close") {
    const updated = await db.guildTicket.updateMany({
      where: { id: key, closedAt: null },
      data: { closedAt: new Date() },
    });
    must(updated.count, "Atendimento já encerrado.");
    const components = [];
    if (c.has("TRANSCRIPT"))
      components.push(buttons([["transcript:" + key, "Baixar conversa"]]));
    if (c.has("RATING"))
      components.push(
        buttons(
          [1, 2, 3, 4, 5].map((v) => [
            "rate:" + key + ":" + v,
            String(v) + " ★",
          ]),
        ),
      );
    await i.channel.send({
      content: "Atendimento encerrado.",
      components,
      allowedMentions: noMentions,
    });
    await i.editReply("Atendimento encerrado.");
    await i.channel.setArchived(true);
    return;
  }
  must(staff && c.has("TICKET"), "Exige Gerenciar tópicos.", 403);
  let assigneeId = discordId;
  if (action === "handoff" && i.isModalSubmit()) {
    must(
      c.has("TRANSFER") &&
        (t.assigneeId === discordId || has(i.member, P.Administrator)),
      "Transferência indisponível.",
    );
    assigneeId = i.fields.getTextInputValue("input").trim();
    const candidate =
      snow.test(assigneeId) && (await currentMember(i.guild, assigneeId));
    must(
      candidate &&
        has(candidate, P.ManageThreads) &&
        moderator(candidate, c) &&
        i.channel.permissionsFor(candidate).has(P.ViewChannel),
      "Escolha um atendente habilitado.",
    );
    await i.channel.members.add(assigneeId);
  } else
    must(
      action === "claim" && c.has("CLAIM") && !t.assigneeId,
      "Este ticket não está disponível para assumir.",
    );
  const result = await db.guildTicket.updateMany({
    where: { id: key, closedAt: null, assigneeId: t.assigneeId },
    data: { assigneeId },
  });
  must(result.count, "O responsável mudou. Confira o ticket.");
  await i.channel.send({
    content: "Responsável • <@" + assigneeId + ">",
    allowedMentions: noMentions,
  });
  await i.editReply("Responsável atualizado.");
}
