import {
  MessageFlags,
  PermissionFlagsBits as P,
  type ChatInputCommandInteraction,
  type GuildMember,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
  type ModalSubmitInteraction,
  type Interaction,
} from "discord.js";
import { HttpError } from "../portal/auth.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { randomInt } from "node:crypto";
import { modules } from "./modules.js";
import {
  config,
  live as liveSet,
  clockDate,
  must,
  snow,
  day,
  type Config,
} from "./config.js";
import {
  calculate,
  record,
  rank,
  level,
  purchase,
  total,
  transfer,
} from "./ledger.js";
import {
  channel,
  currentMember,
  buttons,
  moderator,
  grant,
  has,
  noMentions,
  render,
  card,
  safeRole,
} from "./discord.js";
import { tickets, modal, menu } from "./tickets.js";

type Click =
  | ButtonInteraction<"cached">
  | StringSelectMenuInteraction<"cached">
  | ModalSubmitInteraction<"cached">;
const prompts: Record<string, string> = {
  WARN: "ID do membro e motivo",
  BAN: "ID do membro e motivo",
  KICK: "ID do membro e motivo",
  MUTE: "ID, minutos e motivo (separe com espaços)",
  TEMP_BAN: "ID, minutos e motivo (separe com espaços)",
  CLEAN: "Quantidade de mensagens",
  BIRTHDAY: "Dia e mês (DD/MM) ou remover",
  REP: "ID de outro membro",
  PAY: "ID e valor inteiro separados por espaço",
  BUY: "Número do item da loja",
  SUGGEST: "Sua sugestão",
  USER_INFO: "ID do membro",
  CALC: "Exemplo: 15 * 4",
  TIME: "Exemplo: 2026-12-20 18:30 -03:00",
  REMINDER: "Minutos e mensagem separados por espaço",
  COMMAND: "Nome do comando",
  GAME: "pedra, papel, tesoura ou dado",
};
const permissions: Record<string, bigint> = {
  WARN: P.ModerateMembers,
  BAN: P.BanMembers,
  KICK: P.KickMembers,
  MUTE: P.ModerateMembers,
  TEMP_BAN: P.BanMembers,
  CLEAN: P.ManageMessages,
};
const options = [
  "USER_INFO",
  "STATUS",
  "TIME",
  "CALC",
  "REMINDER",
  "BIRTHDAY",
  "REP",
  "SUGGEST",
  "COMMAND",
  "GAME",
  "TOURNAMENT",
  "RANK",
  "PERIOD_RANK",
  "SEASON",
  "LEVEL_CARD",
  "ACHIEVEMENT",
  "WALLET",
  "DAILY",
  "PAY",
  "STORE",
  "INVENTORY",
  "WARN",
  "KICK",
  "MUTE",
  "BAN",
  "CLEAN",
  "TEMP_BAN",
];
type Invocation = Click | ChatInputCommandInteraction<"cached">;
export const canUse = (i: Invocation, c: Config, k: string) =>
  (!["INVENTORY", "PAY", "DAILY"].includes(k) || c.has("WALLET")) &&
  (k === "BUY" || k === "STORE"
    ? c.has("WALLET") && (c.has("STORE") || c.has("BUY_ROLE"))
    : c.has(k)) &&
  (!permissions[k] ||
    (moderator(i.member, c) && i.memberPermissions.has(permissions[k]!)));
async function target(i: Invocation, id: string) {
  const member = snow.test(id) && (await currentMember(i.guild, id));
  must(
    member && !member.user.bot && member.id !== i.user.id,
    "Escolha outro membro deste servidor.",
  );
  return member;
}
async function moderate(
  i: Invocation,
  db: PrismaClient,
  c: Config,
  code: string,
  args: string[],
) {
  const actor = i.user.id;
  if (code === "CLEAN") {
    const value = Number(args[0]);
    must(
      i.channel?.isTextBased() &&
        "bulkDelete" in i.channel &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= c.limit(code),
      "Confira o canal e a quantidade permitida.",
    );
    const deleted = await i.channel.bulkDelete(value, true);
    await record(
      db,
      i.guildId,
      actor,
      code,
      deleted.size,
      i.channelId ?? undefined,
      actor,
      i.id,
    );
    return deleted.size + " mensagens removidas.";
  }
  const member = await target(i, args.shift() ?? "");
  must(
    member.id !== i.guild.ownerId &&
      !has(member, P.Administrator) &&
      (i.guild.ownerId === actor ||
        i.member.roles.highest.comparePositionTo(member.roles.highest) > 0),
    "A hierarquia do Discord impede esta ação.",
    403,
  );
  const minutes = ["MUTE", "TEMP_BAN"].includes(code)
    ? Number(args.shift())
    : 0;
  if (["MUTE", "TEMP_BAN"].includes(code))
    must(
      Number.isInteger(minutes) && minutes > 0 && minutes <= 40320,
      "Duração de 1 a 40.320 minutos.",
    );
  const reason = args.join(" ").trim();
  must(reason, "Informe o motivo.");
  if (code === "KICK") {
    must(member.kickable, "Sem permissão de expulsão.");
    await member.kick(reason);
  }
  if (code === "MUTE") {
    must(member.moderatable, "Sem permissão para silenciar.");
    await member.timeout(minutes * 60000, reason);
  }
  if (code === "BAN" || code === "TEMP_BAN") {
    must(member.bannable, "Sem permissão para banir.");
    const tag = "Nimbo " + i.id + " • " + reason;
    const job = minutes
      ? await db.communityJob.create({
          data: {
            guildId: i.guildId,
            discordId: member.id,
            kind: "UNBAN",
            body: tag,
            dueAt: new Date(Date.now() + minutes * 60000),
          },
        })
      : null;
    try {
      await member.ban({ reason: tag });
    } catch (error) {
      if (job) await db.communityJob.delete({ where: { id: job.id } });
      throw error;
    }
  }
  await record(
    db,
    i.guildId,
    member.id,
    code,
    minutes || 1,
    reason,
    actor,
    i.id,
  );
  if (code === "WARN") {
    await member
      .send({
        content: "Advertência em " + i.guild.name + " • " + reason,
        allowedMentions: noMentions,
      })
      .catch(() => {});
    const auto = c.one("AUTO_PUNISH");
    if (
      auto &&
      member.moderatable &&
      (await total(
        db,
        i.guildId,
        member.id,
        "WARN",
        new Date(Date.now() - day),
      )) >= auto.value!
    ) {
      await member.timeout(600000, "Advertências em 24h");
      await record(db, i.guildId, member.id, "AUTO_PUNISH", 10);
    }
  }
  const log = c.one("LOG");
  if (log)
    await Promise.resolve()
      .then(() =>
        channel(i.guild, log.channelId!).send({
          content: modules[code]!.name + " • " + member.id + " • " + actor,
          allowedMentions: noMentions,
        }),
      )
      .catch(() => {});
  return "Ação registrada para " + member.displayName + ".";
}
export async function run(
  i: Invocation,
  db: PrismaClient,
  c: Config,
  code: string,
  input: string,
) {
  const g = i.guildId,
    id = i.user.id,
    args = input.split(/\s+/),
    now = new Date();
  const stamp = clockDate();
  const money = c.one("CURRENCY")?.label ?? "moedas";
  if (permissions[code]) return moderate(i, db, c, code, args);
  if (code === "CALC") return calculate(input);
  if (code === "STATUS")
    return (
      "Nimbo online • " +
      i.client.ws.ping +
      " ms • " +
      Math.floor(i.client.uptime / 60000) +
      " minutos."
    );
  if (code === "TIME") {
    must(
      /^\d{4}-\d\d-\d\d \d\d:\d\d [+-]\d\d:\d\d$/.test(input),
      "Use AAAA-MM-DD HH:mm -03:00.",
    );
    const instant = Date.parse(input.replace(" ", "T").replace(" ", ""));
    must(Number.isFinite(instant), "Horário inválido.");
    return "No seu fuso • <t:" + Math.floor(instant / 1000) + ":F>";
  }
  if (code === "USER_INFO") {
    const member = snow.test(input) && (await currentMember(i.guild, input));
    must(member, "Membro indisponível.");
    const u = await member.user.fetch(true);
    return (
      member.displayName +
      " • " +
      u.id +
      "\nConta desde <t:" +
      Math.floor(u.createdTimestamp / 1000) +
      ":D>\n[Avatar](" +
      member.displayAvatarURL({ size: 512 }) +
      ")" +
      (u.bannerURL() ? " • [Banner](" + u.bannerURL({ size: 1024 }) + ")" : "")
    );
  }
  if (code === "COMMAND") {
    const r = c
      .all(code)
      .find((row) => row.trigger!.toLowerCase() === input.toLowerCase());
    must(r, "Comando não configurado.");
    return render(r.body!, i.guild, i.member.displayName);
  }
  if (code === "REMINDER") {
    const minutes = Number(args.shift()),
      body = args.join(" ");
    must(
      Number.isInteger(minutes) && minutes >= 1 && minutes <= 525600 && body,
      "Use minutos e o lembrete.",
    );
    await db.$transaction(
      async (tx) => {
        const where = { guildId: g, discordId: id, kind: "REMINDER" };
        must(
          (await tx.communityJob.count({ where })) < c.limit(code),
          "Limite de lembretes atingido.",
        );
        await tx.communityJob.create({
          data: {
            ...where,
            body,
            dueAt: new Date(Date.now() + minutes * 60000),
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
    return "Lembrete agendado. Mantenha suas mensagens privadas abertas.";
  }
  if (code === "BIRTHDAY") {
    const where = { guildId: g, discordId: id };
    if (input.toLowerCase() === "remover") {
      await db.memberBirthday.deleteMany({ where });
      return "Aniversário removido.";
    }
    const [d, m] = input.split("/").map(Number);
    must(
      /^\d\d\/\d\d$/.test(input) &&
        d &&
        m &&
        m <= 12 &&
        new Date(Date.UTC(2000, m - 1, d)).getUTCDate() === d,
      "Use uma data válida em DD/MM.",
    );
    const data = { day: d, month: m };
    await db.memberBirthday.upsert({
      where: { guildId_discordId: where },
      create: { ...where, ...data },
      update: data,
    });
    return "Aniversário cadastrado para homenagem pública. Use remover para cancelar.";
  }
  if (code === "REP") {
    const member = await target(i, input);
    await record(db, g, member.id, "REP", 1, undefined, id, id + stamp);
    return (
      "Reputação de " +
      member.displayName +
      " • " +
      (await total(db, g, member.id, "REP"))
    );
  }
  if (code === "GAME") {
    const choices = ["pedra", "papel", "tesoura"];
    const dice = input.toLowerCase() === "dado";
    const move = choices.indexOf(input.toLowerCase());
    must(dice || move >= 0, "Escolha pedra, papel, tesoura ou dado.");
    const bot = randomInt(dice ? 6 : 3),
      player = dice ? randomInt(6) : move;
    const win = dice ? player > bot : (player - bot + 3) % 3 === 1;
    if (win && c.has("TOURNAMENT"))
      await record(
        db,
        g,
        id,
        "WIN",
        1,
        undefined,
        undefined,
        id + ":" + Math.floor(Date.now() / 60000),
      );
    return (
      "Você • " +
      (dice ? player + 1 : choices[player]) +
      " | Nimbo • " +
      (dice ? bot + 1 : choices[bot]) +
      "\n" +
      (win ? "Vitória!" : player === bot ? "Empate." : "O Nimbo venceu.")
    );
  }
  if (["RANK", "PERIOD_RANK", "SEASON", "TOURNAMENT"].includes(code)) {
    const ranges: [string, Date, Date][] =
      code === "PERIOD_RANK"
        ? [
            ["7 dias", new Date(Date.now() - 7 * day), now],
            ["30 dias", new Date(Date.now() - 30 * day), now],
          ]
        : code === "RANK"
          ? [["Geral", new Date(0), now]]
          : c.all(code).map((r) => [r.label!, r.startsAt!, r.endsAt!]);
    const rows = [];
    for (const [name, from, to] of ranges) {
      const scores = await rank(
        db,
        g,
        code === "TOURNAMENT" ? "WIN" : "XP",
        from,
        to,
      );
      rows.push(
        "**" +
          name +
          "**\n" +
          (scores
            .map(
              (s, n) => String(n + 1) + ". <@" + s.member + "> • " + s.points,
            )
            .join("\n") || "Sem pontuações."),
      );
    }
    return rows.join("\n\n").slice(0, 1900);
  }
  if (code === "LEVEL_CARD" || code === "ACHIEVEMENT") {
    const xp = await total(db, g, id, "XP"),
      n = level(xp);
    if (code === "ACHIEVEMENT")
      return (
        c
          .all(code)
          .filter((r) => xp >= r.value!)
          .map((r) => r.label)
          .join(" • ")
          .slice(0, 1800) || "Sem conquistas desbloqueadas."
      );
    return {
      files: [
        card(
          c,
          "Nível " + n,
          i.member.displayName,
          xp + " XP • Reputação " + (await total(db, g, id, "REP")),
          (xp - 100 * n * n) / (100 * (2 * n + 1)),
        ),
      ],
    };
  }
  if (code === "SUGGEST") {
    const review = c.one("APPROVAL");
    await channel(i.guild, (review ?? c.one(code))!.channelId!).send({
      content: "Sugestão de <@" + id + ">\n" + input,
      allowedMentions: noMentions,
      components: review
        ? [
            buttons([
              ["accept:" + review.id, "Aprovar"],
              ["reject:" + review.id, "Recusar"],
            ]),
          ]
        : [],
    });
    return review ? "Sugestão enviada para análise." : "Sugestão publicada.";
  }
  must(c.has("WALLET"), "A economia está desativada.");
  if (code === "DAILY")
    await record(
      db,
      g,
      id,
      "COIN",
      c.one(code)!.value!,
      "Recompensa diária",
      undefined,
      "daily:" + id + stamp,
    );
  if (code === "PAY") {
    const member = await target(i, args[0]!);
    await db.$transaction(
      (tx) => transfer(tx, g, id, member.id, Number(args[1]), i.id),
      { isolationLevel: "Serializable" },
    );
  }
  if (code === "STORE") {
    const items = [...c.all(code), ...c.all("BUY_ROLE")];
    return {
      content: "Escolha o item pelo nome e preço. A seleção confirma a compra.",
      components: [
        menu(
          "store:" + id,
          "Comprar com " + money,
          items.map((r) => ({
            label: (r.label + " • " + r.value + " " + money).slice(0, 100),
            value: r.id,
          })),
        ),
        ...(items.length > 25
          ? [buttons([["shop:" + id + ":1", "Próximos itens"]])]
          : []),
      ],
    };
  }
  if (code === "BUY") {
    const selected = [...c.all("STORE"), ...c.all("BUY_ROLE")].find(
      (r) => r.id === input,
    );
    must(
      selected &&
        (!selected.roleId ||
          (safeRole(i.guild.roles.cache.get(selected.roleId)) &&
            !i.member.roles.cache.has(selected.roleId))),
      "Item ou cargo indisponível.",
    );
    const item = await purchase(db, g, id, c, input, i.id);
    if (item.roleId)
      try {
        await grant(i.member, item.roleId);
      } catch {
        await db.$transaction(async (tx) => {
          await tx.memberEntry.deleteMany({
            where: {
              guildId: g,
              discordId: id,
              kind: "PRODUCT",
              productId: item.id,
            },
          });
          await record(
            tx,
            g,
            id,
            "COIN",
            item.value!,
            "Estorno de cargo",
            undefined,
            "refund:" + i.id,
          );
        });
        return "Não foi possível entregar o cargo. Valor devolvido.";
      }
  }
  if (code === "INVENTORY") {
    const products = await db.memberEntry.findMany({
      where: { guildId: g, discordId: id, kind: "PRODUCT" },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const rules = await db.communityRule.findMany({
      where: { set: liveSet(g), id: { in: products.map((p) => p.productId!) } },
    });
    return (
      products
        .map(
          (p) =>
            rules.find((r) => r.id === p.productId)?.label ?? "Item anterior",
        )
        .join("\n")
        .slice(0, 1900) || "Inventário vazio."
    );
  }
  return "Saldo • " + (await total(db, g, id, "COIN")) + " " + money;
}

async function respond(i: Click, db: PrismaClient) {
  const [, action = "", key = "", extra = ""] = i.customId.split(":");
  const c = await config(db, i.guildId);
  if (
    [
      "open",
      "categories",
      "category",
      "submit",
      "claim",
      "close",
      "handoff",
      "rate",
      "transcript",
    ].includes(action)
  )
    return tickets(i, db, c, action, key, extra);
  const verify = c.one("VERIFY");
  if (
    (action === "role" || action === "verify") &&
    verify &&
    verify.id === key
  ) {
    must(
      verify.channelId === i.channelId &&
        verify.runtime?.messageId &&
        i.message?.id === verify.runtime.messageId,
      "Painel de verificação inválido.",
    );
    const lock = c.one("RAID_LOCK")?.runtime?.nextAt;
    must(
      !lock || lock <= new Date(),
      "Verificação temporariamente pausada. Tente novamente mais tarde.",
    );
    const min = c.one("VERIFY_AGE")?.value ?? 0;
    must(
      !min || Date.now() - i.user.createdTimestamp >= min * day,
      "A conta ainda não tem a idade mínima exigida.",
    );
    const phrase = c.one("VERIFY_TEXT")?.label;
    if (phrase && i.isButton()) {
      await i.showModal(
        modal("verify:" + key, "Confirme a frase", "→ " + phrase),
      );
      return;
    }
    if (phrase)
      must(
        i.isModalSubmit() &&
          i.fields.getTextInputValue("input").trim() === phrase,
        "A frase não confere.",
      );
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await grant(i.member, verify.roleId!);
    await i.editReply("Participação confirmada.");
    return;
  }
  if (
    ["role", "yes", "no", "join", "accept", "reject"].includes(action) &&
    i.isButton()
  ) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const r = c.rows.find((r) => r.id === key);
    must(
      r &&
        c.all(r.featureCode).some((v) => v.id === key) &&
        r.channelId === i.channelId,
      "Este painel foi desativado.",
    );
    if (["accept", "reject"].includes(action)) {
      must(
        r.featureCode === "APPROVAL" &&
          c.has("SUGGEST") &&
          i.memberPermissions.has(P.ManageMessages) &&
          moderator(i.member, c),
        "Moderação indisponível.",
        403,
      );
      must(i.message.author.id === i.client.user.id, "Mensagem inválida.");
      const ref = i.message.id;
      await record(
        db,
        i.guildId,
        i.user.id,
        "SUGGESTION",
        action === "accept" ? 1 : 0,
        undefined,
        undefined,
        ref,
      );
      if (action === "accept")
        await channel(i.guild, c.one("SUGGEST")!.channelId!).send({
          content: i.message.content,
          allowedMentions: noMentions,
        });
      await i.message.edit({
        content:
          i.message.content +
          "\n" +
          (action === "accept" ? "Aprovada" : "Recusada"),
        components: [],
      });
      await i.editReply("Decisão registrada.");
      return;
    }
    must(r.runtime?.messageId === i.message.id, "Painel inválido.");
    if (action === "role") {
      must(r.featureCode === "ROLE_PANEL", "Cargo indisponível.");
      const remove =
        r.featureCode === "ROLE_PANEL" && i.member.roles.cache.has(r.roleId!);
      await grant(i.member, r.roleId!, remove);
      await i.editReply(remove ? "Cargo removido." : "Cargo atribuído.");
      return;
    }
    must(
      r.featureCode === (action === "join" ? "GIVEAWAY" : "POLL") &&
        r.endsAt &&
        r.endsAt > new Date(),
      "Participação encerrada.",
    );
    const required = c.one("REQUIRED_ROLE")?.roleId;
    must(
      action !== "join" || !required || i.member.roles.cache.has(required),
      "Este sorteio exige outro cargo.",
    );
    const choice =
      action === "join"
        ? i.member.roles.cache.has(c.one("BONUS_ROLE")?.roleId ?? "")
          ? 2
          : 1
        : action === "yes"
          ? 1
          : 0;
    const data = { ruleId: r.id, discordId: i.user.id };
    await db.communityVote.upsert({
      where: { ruleId_discordId: data },
      create: { ...data, choice },
      update: { choice },
    });
    await i.editReply("Participação registrada.");
    return;
  }
  must(key === i.user.id, "Abra sua própria central.", 403);
  if (action === "menu") {
    const allowed = options.filter((k) => canUse(i, c, k));
    const components = [];
    for (let start = 0; start < allowed.length; start += 20)
      components.push(
        menu(
          "run:" + key,
          "Escolha uma função • " + (start / 20 + 1),
          allowed
            .slice(start, start + 20)
            .map((k) => ({ label: modules[k]!.name, value: k })),
        ),
      );
    await i.reply({
      flags: MessageFlags.Ephemeral,
      content: allowed.length
        ? "Funções ativas nesta comunidade"
        : "Nenhuma função interativa ativada. Configure os módulos no portal.",
      components,
    });
    return;
  }
  if (action === "shop" && i.isButton()) {
    const items = [...c.all("STORE"), ...c.all("BUY_ROLE")],
      page = Number(extra),
      start = page * 25;
    must(c.has("WALLET") && items[start], "Página indisponível.");
    const next = items.length > start + 25 ? page + 1 : 0;
    await i.update({
      components: [
        menu(
          "store:" + key,
          "Escolha o item para comprar",
          items
            .slice(start, start + 25)
            .map((r) => ({ label: r.label + " • " + r.value, value: r.id })),
        ),
        buttons([
          [
            "shop:" + key + ":" + next,
            next ? "Próximos itens" : "Voltar ao início",
          ],
        ]),
      ],
    });
    return;
  }
  if (action === "store" && i.isStringSelectMenu()) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await run(i, db, c, "BUY", i.values[0]!);
    await i.editReply(
      typeof result === "string" ? result : "Compra concluída.",
    );
    return;
  }
  const k = i.isStringSelectMenu() ? i.values[0]! : extra;
  must(
    (options.includes(k) || k === "BUY") && canUse(i, c, k),
    "Função indisponível.",
    403,
  );
  if (!i.isModalSubmit() && prompts[k]) {
    await i.showModal(
      modal(
        "run:" + key + ":" + k,
        modules[k]?.name ?? "Comprar",
        prompts[k]!,
        k === "SUGGEST",
      ),
    );
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await run(
    i,
    db,
    c,
    k,
    i.isModalSubmit() ? i.fields.getTextInputValue("input").trim() : "",
  );
  await i.editReply({
    ...(typeof result === "string" ? { content: result } : result),
    allowedMentions: noMentions,
  });
}
export async function communityInteraction(i: Interaction, db: PrismaClient) {
  if (
    !i.inCachedGuild() ||
    !(i.isModalSubmit() || i.isStringSelectMenu() || i.isButton()) ||
    i.customId.startsWith("community:direct:") ||
    !i.customId.startsWith("community:")
  )
    return;
  try {
    await respond(i, db);
  } catch (e) {
    const content =
      e instanceof HttpError
        ? e.message
        : e && typeof e === "object" && "code" in e && e.code === "P2002"
          ? "Ação já registrada neste período."
          : "Ação indisponível. Confira as permissões do Nimbo e a configuração do servidor.";
    if (i.deferred || i.replied) await i.editReply({ content }).catch(() => {});
    else
      await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
}
