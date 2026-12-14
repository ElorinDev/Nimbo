import {
  MessageFlags,
  ButtonStyle,
  PermissionFlagsBits as P,
  type Interaction,
  type Message,
  type ChatInputCommandInteraction,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { commandPermissions } from "../commands.js";
import {
  findCommand,
  missingFeatures,
  type CommandName,
} from "../command-catalog.js";
import { effectiveMode, type SettingsRepository } from "../settings.js";
import { loadContext } from "../handlers.js";
import { buildPanel } from "../panels.js";
import { HttpError } from "../portal/auth.js";
import {
  config,
  must,
  snapshot,
  createRule,
  snow,
  type Db,
  type Config,
} from "./config.js";
import {
  buttons,
  noMentions,
  resources,
  validateResources,
  currentMember,
} from "./discord.js";
import { restore } from "./routes.js";
import { tickets, menu } from "./tickets.js";
import { canUse, run } from "./actions.js";
import { total } from "./ledger.js";

type Direct =
  | ChatInputCommandInteraction<"cached">
  | ButtonInteraction<"cached">
  | ModalSubmitInteraction<"cached">
  | StringSelectMenuInteraction<"cached">;
const privateReply = {
  flags: MessageFlags.Ephemeral,
  allowedMentions: noMentions,
} as const;
const actions: Partial<Record<CommandName, string>> = {
  ban: "BAN",
  kick: "KICK",
  mute: "MUTE",
  limpar: "CLEAN",
  saldo: "WALLET",
  daily: "DAILY",
  nivel: "LEVEL_CARD",
  ranking: "RANK",
  usuario: "USER_INFO",
};

export async function checkCommand(db: Db, c: Config, name: CommandName) {
  const spec = findCommand(name);
  must(
    spec && !missingFeatures(spec, c.plan.features).length,
    "O plano deste servidor não inclui os recursos deste comando.",
    403,
  );
  const blocked = await db.planCommandBlock.findUnique({
    where: { planId_command: { planId: c.plan.planId, command: name } },
  });
  must(!blocked, "Este comando está desativado no plano do servidor.", 403);
}

export function prefixRequest(content: string, prefix: string) {
  if (!content.startsWith(prefix)) return;
  const [word, ...args] = content.slice(prefix.length).trim().split(/\s+/u);
  const spec = findCommand(word?.toLowerCase() ?? "");
  if (!spec) return;
  if (args[0]) args[0] = args[0].replace(/^<@!?(\d{17,20})>$/u, "$1");
  return { name: spec[0], input: args.join(" ") };
}

// A message cannot receive an ephemeral reply. Keep a short-lived, single-use
// invitation bound to the original author, guild and channel.
type Invitation = {
  guild: string;
  channel: string;
  user: string;
  name: CommandName;
  input: string;
  prefix: string;
  until: number;
};
const pending = new Map<string, Invitation>();
export async function prefixCommand(
  m: Message<true>,
  repo: SettingsRepository,
) {
  if (!m.content || m.author.bot || m.webhookId || !m.member) return false;
  // Avoid a database query for ordinary messages.
  const first = m.content.trim().split(/\s+/, 2);
  const after = [...first[0]!].slice(1).join("") || first[1] || "";
  if (!findCommand(after.toLowerCase())) return false;
  const settings = await repo.getForExecution(m.guildId);
  if (settings.mode === "SLASH") return false;
  const request = prefixRequest(m.content, settings.prefix);
  if (!request) return false;
  const now = Date.now();
  if (pending.size >= 1000) return true;
  const messageId = m.id;
  const expiry = setTimeout(() => pending.delete(messageId), 120000);
  expiry.unref();
  pending.set(m.id, {
    ...request,
    user: m.author.id,
    guild: m.guildId,
    channel: m.channelId,
    prefix: settings.prefix,
    until: now + 120000,
  });
  try {
    await m.reply({
      content: "Só você pode continuar. O botão expira em 2 minutos.",
      allowedMentions: noMentions,
      components: [
        buttons([["direct:prefix:" + m.id, "Executar /" + request.name]]),
      ],
    });
  } catch (error) {
    clearTimeout(expiry);
    pending.delete(m.id);
    throw error;
  }
  return true;
}

function slashInput(
  i: ChatInputCommandInteraction<"cached">,
  name: CommandName,
) {
  const o = i.options;
  if (name === "limpar") return String(o.getInteger("quantidade", true));
  if (name === "usuario" || name === "avatar")
    return o.getUser("membro")?.id ?? i.user.id;
  if (name === "ban" || name === "kick" || name === "mute")
    return [
      o.getUser("membro", true).id,
      ...(name === "mute" ? [o.getInteger("minutos", true)] : []),
      o.getString("motivo", true),
    ].join(" ");
  if (name === "enquete" || name === "sorteio")
    return [
      o.getInteger("minutos", true),
      ...(name === "sorteio" ? [o.getInteger("ganhadores") ?? 1] : []),
      o.getString("titulo", true),
    ].join(" ");
  return "";
}

async function execute(
  i: Direct,
  repo: SettingsRepository,
  prefixEnabled: boolean,
) {
  const db = repo.database;
  const [, , step = "", key = "", extra = ""] = i.isChatInputCommand()
    ? []
    : i.customId.split(":");
  const ticketStep = ["category", "categories", "submit"].includes(step);
  let name: CommandName;
  let input = "";
  if (i.isChatInputCommand()) {
    const spec = findCommand(i.commandName);
    if (!spec) return;
    name = spec[0];
    input = slashInput(i, name);
  } else if (step === "prefix" && i.isButton()) {
    const item = pending.get(key);
    must(
      item &&
        item.until > Date.now() &&
        item.user === i.user.id &&
        item.guild === i.guildId &&
        item.channel === i.channelId,
      "Convite expirado ou de outro membro. Use o comando novamente.",
    );
    pending.delete(key);
    const settings = await repo.getForExecution(i.guildId);
    must(
      prefixEnabled &&
        settings.mode !== "SLASH" &&
        settings.prefix === item.prefix,
      "O prefixo mudou. Confira /ajuda.",
    );
    name = item.name;
    input = item.input;
  } else if (ticketStep) name = "ticket";
  else {
    must(key === i.user.id, "Abra seu próprio comando.", 403);
    if (step === "pick" || step === "confirm") name = "restaurar";
    else if (step === "buy" || step === "products") name = "comprar";
    else if (step === "view") name = "loja";
    else return;
  }
  const perm = commandPermissions[name];
  must(
    !perm || i.memberPermissions.has(perm),
    "Você não tem a permissão do Discord necessária para este comando.",
    403,
  );
  // Tickets can open modals, so they must receive the initial interaction.
  if (step === "confirm" && i.isButton()) await i.deferUpdate();
  else if (!["ticket", "fechar", "assumir"].includes(name))
    await i.deferReply(privateReply);
  const settings = i.isChatInputCommand()
    ? await repo.get(i.guildId)
    : undefined;
  const c = await config(db, i.guildId);
  if (settings && prefixEnabled && c.plan.features.includes("CUSTOM_PREFIX")) {
    must(
      effectiveMode(settings.mode, prefixEnabled) !== "PREFIX",
      "Use " + settings.prefix + name + " neste servidor.",
    );
  }
  await checkCommand(db, c, name);
  const user = i.user.id;
  const guildId = i.guildId;
  if (name === "configurar" || name === "servidor") {
    const ctx = await loadContext(i, repo, prefixEnabled);
    return i.editReply(
      buildPanel(name === "configurar" ? "admin" : "server", ctx),
    );
  }
  if (name === "ticket") {
    if (ticketStep) return tickets(i, db, c, step, key, extra, true);
    const panel = c.all("TICKET").find((r) => r.channelId === i.channelId);
    must(panel, "Use este comando no canal de um painel de atendimento ativo.");
    return tickets(i, db, c, "open", panel.id, "", true);
  }
  if (name === "assumir" || name === "fechar") {
    const t = await db.guildTicket.findFirst({
      where: { guildId, threadId: i.channelId, closedAt: null },
    });
    must(t && c.has("TICKET"), "Use este comando dentro de um ticket aberto.");
    return tickets(
      i,
      db,
      c,
      name === "assumir" ? "claim" : "close",
      t.id,
      "",
      true,
    );
  }
  if (name === "restaurar" && step !== "confirm") {
    const copies = await db.communitySet.findMany({
      where: {
        guildId,
        kind: {
          in: [
            ...(c.has("BACKUP") ? ["BACKUP"] : []),
            ...(c.has("AUTO_BACKUP") ? ["DAILY"] : []),
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 14,
    });
    must(copies.length, "Não há cópias disponíveis neste servidor.");
    const title = (r: (typeof copies)[number]) =>
      (r.kind === "DAILY" ? "Diária" : "Manual") +
      " • " +
      r.createdAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    if (step === "pick" && i.isStringSelectMenu()) {
      const selected = copies.find((r) => r.id === i.values[0]);
      must(selected, "Cópia indisponível.");
      return i.editReply({
        content:
          "Restaurar " +
          title(selected) +
          " (Brasília)? Isso substitui as regras permanentes deste servidor e pode republicar painéis.",
        components: [
          buttons([
            [
              "direct:confirm:" + user + ":" + selected.id,
              "Confirmar restauração",
              ButtonStyle.Danger,
            ],
          ]),
        ],
      });
    }
    return i.editReply({
      content: "Escolha a cópia das regras (horário de Brasília).",
      components: [
        menu(
          "direct:pick:" + user,
          "Cópias deste servidor",
          copies.map((r) => ({ label: title(r), value: r.id })),
        ),
      ],
    });
  }
  if (
    name === "backup" ||
    name === "restaurar" ||
    name === "sorteio" ||
    name === "enquete"
  ) {
    const access = await resources(i.guild, user);
    must(
      access.admin,
      "Somente administradores deste servidor podem alterar as regras.",
      403,
    );
    await db.$transaction(
      async (tx) => {
        const active = await config(tx, guildId);
        await checkCommand(tx, active, name);
        if (name === "backup")
          await snapshot(
            tx,
            guildId,
            "BACKUP",
            new Date().toISOString(),
            active,
          );
        else if (name === "restaurar") {
          must(
            i.isButton() &&
              step === "confirm" &&
              extra &&
              Date.now() - i.message.createdTimestamp < 120000,
            "Confirmação expirada. Abra /restaurar novamente.",
          );
          const copy = await tx.communitySet.findFirst({
            where: { id: extra, guildId, kind: { in: ["BACKUP", "DAILY"] } },
          });
          must(copy, "Cópia inválida.");
          await restore(tx, guildId, copy.id, access, active);
        } else {
          const args = input.split(/\s+/);
          const minutes = Number(args.shift());
          const value = name === "sorteio" ? Number(args.shift()) : undefined;
          const label = args.join(" ");
          must(
            Number.isInteger(minutes) &&
              minutes >= 2 &&
              minutes <= 525600 &&
              label,
            "Use minutos (2 a 525600), número de ganhadores se for sorteio e título.",
          );
          const featureCode = name === "sorteio" ? "GIVEAWAY" : "POLL";
          validateResources(
            { channelId: i.channelId, roleId: null, featureCode },
            access,
          );
          must(
            i.channel &&
              "permissionsFor" in i.channel &&
              i.guild.members.me &&
              i.channel
                .permissionsFor(i.guild.members.me)
                ?.has([P.ViewChannel, P.SendMessages]),
            "O Nimbo precisa ver e enviar mensagens neste canal.",
          );
          await createRule(tx, guildId, {
            featureCode,
            channelId: i.channelId,
            label,
            value,
            endsAt: new Date(Date.now() + minutes * 60000).toISOString(),
          });
        }
        await tx.auditEvent.create({
          data: {
            // Replaying the confirmation must roll back the entire transaction.
            ...(name === "restaurar" && i.isButton()
              ? { id: "restore-" + i.message.id }
              : {}),
            guildId,
            action: "COMMUNITY_CHANGED",
            detail: "Discord • /" + name + " • " + user,
          },
        });
      },
      { isolationLevel: "Serializable", timeout: 30000 },
    );
    return i.editReply({
      content:
        name === "backup"
          ? "Cópia das regras criada."
          : name === "restaurar"
            ? "Regras da comunidade restauradas."
            : "Evento agendado para publicação neste canal no próximo ciclo do Nimbo.",
      components: [],
    });
  }
  if (name === "loja" || name === "comprar") {
    const items = [...c.all("STORE"), ...c.all("BUY_ROLE")];
    must(
      c.has("WALLET") && items.length,
      "Ative a carteira e cadastre os itens da loja.",
    );
    if (step === "buy" && i.isStringSelectMenu()) {
      const result = await run(i, db, c, "BUY", i.values[0]!);
      return i.editReply(
        typeof result === "string" ? result : "Compra concluída.",
      );
    }
    const start = Number(extra || 0);
    must(
      Number.isSafeInteger(start) && start >= 0 && items[start],
      "Página indisponível.",
    );
    const page = items.slice(start, start + 15).map((r) => ({
      label: (
        r.label +
        " • " +
        r.value +
        " " +
        (c.one("CURRENCY")?.label ?? "moedas")
      ).slice(0, 100),
      value: r.id,
    }));
    const buy = name === "comprar";
    const next = start + 15 < items.length ? start + 15 : 0;
    return i.editReply({
      content: buy
        ? "Ao selecionar um item, você confirma a compra com moedas virtuais."
        : page.map((r) => r.label).join("\n"),
      allowedMentions: noMentions,
      components: [
        ...(buy ? [menu("direct:buy:" + user, "Comprar item", page)] : []),
        ...(items.length > 15
          ? [
              buttons([
                [
                  "direct:" +
                    (buy ? "products" : "view") +
                    ":" +
                    user +
                    ":" +
                    next,
                  next ? "Mais itens" : "Voltar ao início",
                ],
              ]),
            ]
          : []),
      ],
    });
  }
  if (name === "rank") {
    must(c.has("RANK"), "Ative o ranking nas funções da comunidade.");
    const xp = await total(db, guildId, user, "XP");
    const ahead = await db.memberEntry.groupBy({
      by: ["discordId"],
      where: { guildId, kind: "XP" },
      having: { amount: { _sum: { gt: xp } } },
    });
    return i.editReply(
      xp > 0
        ? "Sua posição • " + (ahead.length + 1) + "º • " + xp + " XP"
        : "Você ainda não recebeu XP neste servidor.",
    );
  }
  if (name === "avatar") {
    must(
      c.has("USER_INFO"),
      "Ative a consulta de membros nas funções da comunidade.",
    );
    const id = input || user;
    const member = snow.test(id) && (await currentMember(i.guild, id));
    must(member, "Membro indisponível.");
    return i.editReply({
      embeds: [
        {
          title: "Avatar",
          image: { url: member.displayAvatarURL({ size: 1024 }) },
        },
      ],
    });
  }
  const code = actions[name];
  must(
    code && canUse(i, c, code),
    "Confira as permissões e se a função está ativa nas configurações deste servidor.",
    403,
  );
  if (name === "usuario" && !input) input = user;
  if (name === "limpar")
    must(/^\d+$/.test(input), "Informe a quantidade de mensagens.");
  if (["ban", "mute", "kick"].includes(name))
    must(input.length <= 450, "Use um motivo mais curto.");
  const result = await run(i, db, c, code, input);
  await i.editReply({
    ...(typeof result === "string" ? { content: result } : result),
    allowedMentions: noMentions,
  });
}

export async function directInteraction(
  i: Interaction,
  repo: SettingsRepository,
  prefixEnabled: boolean,
) {
  if (!i.inCachedGuild()) return;
  if (i.isChatInputCommand()) {
    if (!findCommand(i.commandName)) return;
  } else if (
    !(i.isButton() || i.isModalSubmit() || i.isStringSelectMenu()) ||
    !i.customId.startsWith("community:direct:")
  )
    return;
  try {
    await execute(i, repo, prefixEnabled);
  } catch (e) {
    const content =
      e instanceof HttpError
        ? e.message
        : (e as { code?: string })?.code === "P2002"
          ? "Ação já registrada neste período."
          : "Não foi possível executar o comando. Confira as permissões e as configurações do servidor.";
    if (i.deferred || i.replied)
      await i
        .editReply({ content, components: [], allowedMentions: noMentions })
        .catch(() => {});
    else await i.reply({ ...privateReply, content }).catch(() => {});
  }
}
