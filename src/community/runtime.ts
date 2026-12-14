import {
  ChannelType,
  Events,
  PermissionFlagsBits as P,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type PartialGuildMember,
} from "discord.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { SettingsRepository } from "../settings.js";
import {
  config,
  clockDate,
  day,
  digest,
  live,
  snapshot,
  type Config,
  type Rule,
} from "./config.js";
import {
  level,
  rewardActivity,
  metric,
  record,
  draw,
  summary,
} from "./ledger.js";
import {
  channel,
  grant,
  render,
  card,
  noMentions,
  has,
  publish,
} from "./discord.js";
import { notice } from "./feeds.js";
import { prefixCommand } from "./direct.js";
import { communityInteraction } from "./actions.js";

const roleJobId = (member: GuildMember, roleId: string) =>
  digest(
    [member.guild.id, member.id, member.joinedTimestamp, roleId].join(":"),
  );
const named = new Set([
  "VERIFY",
  "ROLE_PANEL",
  "TICKET",
  "EMBED",
  "GIVEAWAY",
  "POLL",
]);
const feeds = new Set(["RSS", "YOUTUBE", "TWITCH"]);
const timers = new Set([
  "REPEAT",
  "SCHEDULE",
  "CLEAN_TIMER",
  "COUNT",
  "MONTHLY",
  "NICK",
  "AUTO_BACKUP",
  "BIRTHDAY",
  "SLA",
]);
export function violates(
  c: Config,
  channelId: string,
  text: string,
  roles: ReadonlySet<string> = new Set(),
) {
  const value = text.toLowerCase();
  return (
    (c.has("INVITE") &&
      /(?:discord\.gg|discord(?:app)?\.com\/invite)\//i.test(value)) ||
    [...c.all("WORD"), ...c.all("FILTER"), ...c.all("ROLE_FILTER")].some(
      (r) =>
        (!r.channelId || r.channelId === channelId) &&
        (!r.roleId || roles.has(r.roleId)) &&
        value.includes(r.trigger!.toLowerCase()),
    )
  );
}
export class CommunityRuntime {
  private events = new Map<string, number[]>();
  private clock: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private stopped = false;
  private db: PrismaClient;
  constructor(
    private repo: SettingsRepository,
    private client: Client,
    private track: (p: Promise<unknown>) => void,
    private prefix: boolean,
  ) {
    this.db = repo.database;
  }
  private submit(fn: () => Promise<unknown>) {
    if (this.stopped) return;
    this.track(
      fn().catch((e) => {
        if (e?.code !== "P2002")
          console.warn(
            "[Nimbo] Evento da comunidade indisponível.",
            String(e?.code ?? "DISCORD").slice(0, 20),
          );
      }),
    );
  }
  start() {
    const client = this.client;
    client.on(Events.InteractionCreate, (i) =>
      this.submit(() => communityInteraction(i, this.db)),
    );
    client.on(Events.GuildMemberAdd, (m) =>
      this.submit(() => this.member(m, true)),
    );
    client.on(Events.GuildMemberRemove, (m) =>
      this.submit(() => this.member(m, false)),
    );
    client.once(Events.ClientReady, () => {
      const run = () => {
        if (!this.running)
          this.submit(async () => {
            this.running = true;
            try {
              await this.tick();
            } finally {
              this.running = false;
            }
          });
      };
      this.clock = setInterval(run, 60000);
      this.clock.unref();
      run();
    });
  }
  stop() {
    this.stopped = true;
    clearInterval(this.clock);
    this.events.clear();
  }
  private count(key: string, window = 10000) {
    const now = Date.now();
    const items = (this.events.get(key) ?? []).filter((v) => v > now - window);
    items.push(now);
    this.events.set(key, items);
    return items.length;
  }
  private async score(
    guild: Guild,
    member: GuildMember,
    c: Config,
    voice = false,
  ) {
    const xp = await rewardActivity(
      this.db,
      guild.id,
      member.id,
      c,
      [...member.roles.cache.keys()],
      voice,
    );
    if (xp === undefined) return;
    for (const r of c.all("LEVEL_ROLE"))
      if (level(xp) >= r.value! && !member.roles.cache.has(r.roleId!))
        await grant(member, r.roleId!).catch(() => {});
  }
  async message(m: Message) {
    if (
      this.stopped ||
      !m.inGuild() ||
      !m.member ||
      m.author.bot ||
      m.webhookId
    )
      return false;
    const guildId = m.guildId,
      discordId = m.author.id;
    if (m.channel.isThread()) {
      const ticket = await this.db.guildTicket.findFirst({
        where: { threadId: m.channelId, guildId },
      });
      if (ticket) {
        if (this.prefix && (await prefixCommand(m, this.repo))) return true;
        if (!ticket.closedAt && m.content) {
          const c = await config(this.db, guildId);
          if (c.has("TICKET") && (c.has("TRANSCRIPT") || c.has("DESK")))
            await this.db.guildTicketMessage.create({
              data: {
                id: m.id,
                ticketId: ticket.id,
                discordId,
                body: m.content,
              },
            });
        }
        return true;
      }
    }
    const enabled = await this.db.communitySet.findUnique({
      where: { guildId_kind_name: live(guildId) },
      select: { id: true },
    });
    if (!enabled) return this.prefix && prefixCommand(m, this.repo);
    const c = await config(this.db, guildId);
    if (
      !has(m.member, P.ManageMessages) &&
      !m.member.permissionsIn(m.channel).has(P.ManageMessages)
    ) {
      const spam = c.one("SPAM"),
        repeat = c.one("REPEAT_SPAM");
      const repeated =
        repeat &&
        m.content &&
        this.count(
          "repeat:" +
            guildId +
            ":" +
            discordId +
            ":" +
            digest(m.content.trim().toLowerCase()),
          30000,
        ) > repeat.value!;
      if (
        (spam && this.count(guildId + ":" + discordId) > spam.value!) ||
        repeated ||
        violates(
          c,
          m.channelId,
          m.content,
          new Set(m.member.roles.cache.keys()),
        )
      ) {
        if (m.deletable) {
          await m.delete();
          if (this.count("filter:" + guildId + discordId) === 1)
            await record(this.db, guildId, discordId, "FILTER", 1, m.channelId);
        }
        return true;
      }
    }
    if (c.has("MESSAGES")) await metric(this.db, guildId, "messages");
    if (c.has("XP") || c.has("ACTIVITY_REWARD"))
      this.submit(() => this.score(m.guild, m.member!, c));
    if (!m.content) return false;
    let cmd = "";
    if (
      c.has("COMMAND") &&
      this.prefix &&
      c.plan.features.includes("CUSTOM_PREFIX")
    ) {
      const settings = await this.repo.get(guildId);
      if (settings.mode !== "SLASH" && m.content.startsWith(settings.prefix))
        cmd = m.content.slice(settings.prefix.length).trim().toLowerCase();
    }
    // Respect an exact legacy trigger already configured before native commands existed.
    if (
      this.prefix &&
      !c.all("COMMAND").some((r) => r.trigger!.toLowerCase() === cmd) &&
      (await prefixCommand(m, this.repo))
    )
      return true;
    const rule = [
      ...c.all("CONDITION"),
      ...c.all("COMMAND"),
      ...c.all("REPLY"),
    ].find(
      (r) =>
        r.trigger!.toLowerCase() ===
          (r.featureCode === "COMMAND"
            ? cmd
            : m.content.trim().toLowerCase()) &&
        (!r.channelId || r.channelId === m.channelId) &&
        (!r.roleId || m.member!.roles.cache.has(r.roleId)),
    );
    if (rule && this.count("reply:" + guildId + discordId, 4000) <= 2) {
      await m.reply({
        content: render(rule.body!, m.guild, m.member.displayName),
        allowedMentions: noMentions,
      });
    }
    return false;
  }
  async member(m: GuildMember | PartialGuildMember, join: boolean) {
    if (m.user.bot) return;
    const g = m.guild,
      c = await config(this.db, g.id);
    if (c.has("GROWTH")) await metric(this.db, g.id, join ? "joins" : "leaves");
    const send = async (code: string, text?: string) => {
      const rule = c.one(code);
      if (!rule) return;
      const content = render(text ?? rule.body!, g, m.user.username);
      await channel(g, rule.channelId!).send({
        content,
        allowedMentions: noMentions,
        ...(code === "WELCOME" && c.has("WELCOME_CARD")
          ? { files: [card(c, "Boas-vindas", m.user.username, g.name)] }
          : {}),
      });
    };
    const message = (join ? "Entrada • " : "Saída • ") + m.id;
    await send("LOG", message).catch(() => {});
    if (!join || m.partial) {
      await send("GOODBYE");
      return;
    }
    const raid = c.one("RAID"),
      young = c.one("YOUNG");
    const age = (Date.now() - m.user.createdTimestamp) / day;
    const windowSeconds = c.one("RAID_WINDOW")?.value ?? 10;
    const count = this.count("raid:" + g.id, windowSeconds * 1000);
    const pause = c.one("RAID_LOCK");
    if (raid && pause && count >= raid.value!) {
      await this.db.ruleRuntime.update({
        where: { ruleId: pause.id },
        data: { nextAt: new Date(Date.now() + pause.value! * 60000) },
      });
    }
    if (raid && count === raid.value)
      await send(
        "RAID",
        "Alerta • " + count + " entradas em " + windowSeconds + " segundos.",
      ).catch(() => {});
    if (young && age < young.value!)
      await send("YOUNG", "Conta recente • " + m.id).catch(() => {});
    if (
      (pause?.runtime?.nextAt && pause.runtime.nextAt > new Date()) ||
      (raid && count >= raid.value!) ||
      (young && age < young.value!)
    )
      return;
    await send("WELCOME").catch(() => {});
    if (c.has("DM"))
      await m
        .send({
          content: render(c.one("DM")!.body!, g, m.displayName),
          allowedMentions: noMentions,
        })
        .catch(() => {});
    for (const r of [
      ...c.all("AUTO_ROLE"),
      ...c.all("ROLE_CONDITION"),
      ...c.all("TEMP_ROLE"),
    ]) {
      if (
        (r.featureCode === "ROLE_CONDITION" && age < r.value!) ||
        m.roles.cache.has(r.roleId!)
      )
        continue;
      if (r.featureCode !== "TEMP_ROLE") {
        await grant(m, r.roleId!).catch(() => {});
        continue;
      }
      if (!m.joinedTimestamp) continue;
      // A remoção só vale para o vínculo de entrada que recebeu o cargo.
      const id = roleJobId(m, r.roleId!);
      await this.db.communityJob.create({
        data: {
          id,
          guildId: g.id,
          discordId: m.id,
          kind: "REMOVE",
          body: r.roleId!,
          dueAt: new Date(Date.now() + r.value! * 60000),
        },
      });
      try {
        await grant(m, r.roleId!);
      } catch {
        await this.db.communityJob.deleteMany({ where: { id } });
      }
    }
  }
  private async job(g: Guild, c: Config) {
    const due = await this.db.communityJob.findMany({
      where: { guildId: g.id, dueAt: { lte: new Date() } },
      orderBy: { dueAt: "asc" },
      take: 100,
    });
    for (const job of due) {
      try {
        if (job.kind === "REMINDER" && c.has("REMINDER")) {
          const member = await g.members.fetch(job.discordId);
          await member.send({
            content: "Lembrete • " + job.body,
            allowedMentions: noMentions,
          });
        }
        if (job.kind === "UNBAN") {
          const ban = await g.bans.fetch(job.discordId);
          if (ban.reason === job.body)
            await g.members.unban(job.discordId, "Nimbo • Prazo concluído");
        }
        if (job.kind === "REMOVE") {
          const member = await g.members.fetch({
            user: job.discordId,
            force: true,
          });
          if (
            member.joinedTimestamp &&
            job.id === roleJobId(member, job.body) &&
            member.roles.cache.has(job.body)
          )
            await grant(member, job.body, true);
        }
      } catch (e) {
        if (
          ![10007, 10026, 50007].includes(Number((e as { code?: number }).code))
        )
          continue;
      }
      await this.db.communityJob.deleteMany({ where: { id: job.id } });
    }
  }
  async tick() {
    for (const [key, rows] of this.events)
      if (rows.at(-1)! < Date.now() - 60000) this.events.delete(key);
    for (const guild of this.client.guilds.cache.values()) {
      if (this.stopped) return;
      const id = guild.id;
      const settings = await this.db.communitySet.findUnique({
        where: { guildId_kind_name: live(id) },
        select: { id: true },
      });
      if (!settings) continue;
      const c = await config(this.db, id);
      await this.job(guild, c);
      if (c.has("VOICE") || c.has("VOICE_XP")) {
        const members = [...guild.voiceStates.cache.values()].filter(
          (v) =>
            v.channelId &&
            v.channelId !== guild.afkChannelId &&
            v.member &&
            !v.member.user.bot &&
            !v.deaf,
        );
        if (members.length && c.has("VOICE"))
          await metric(this.db, id, "voice", members.length);
        if (c.has("VOICE_XP"))
          for (const v of members)
            await this.score(guild, v.member!, c, true).catch(() => {});
      }
      for (const rule of c.rows) {
        if (this.stopped) return;
        if (
          !rule.runtime ||
          (rule.runtime.nextAt && rule.runtime.nextAt > new Date()) ||
          !c.all(rule.featureCode).includes(rule)
        )
          continue;
        if (
          !named.has(rule.featureCode) &&
          !feeds.has(rule.featureCode) &&
          !timers.has(rule.featureCode)
        )
          continue;
        try {
          await this.execute(guild, c, rule);
        } catch {
          await this.db.ruleRuntime.update({
            where: { ruleId: rule.id },
            data: { status: "ERROR", nextAt: new Date(Date.now() + 300000) },
          });
        }
      }
    }
  }
  private async execute(g: Guild, c: Config, r: Rule) {
    const kind = r.featureCode,
      now = new Date(),
      runtime = r.runtime!;
    const save = (
      status: string,
      minutes = 0,
      cursor = runtime.cursor,
      messageId = runtime.messageId,
    ) =>
      this.db.ruleRuntime.update({
        where: { ruleId: r.id },
        data: {
          status,
          cursor,
          messageId,
          nextAt: minutes ? new Date(Date.now() + minutes * 60000) : null,
        },
      });
    const target = () => channel(g, r.channelId!);
    const send = (content: string) =>
      target().send({ content, allowedMentions: noMentions });
    if (named.has(kind)) {
      if (r.endsAt && r.endsAt <= now) {
        if (!runtime.messageId) return save("DONE");
        const votes = await this.db.communityVote.findMany({
          where: { ruleId: r.id },
        });
        let result = "";
        if (kind === "POLL") {
          const yes = votes.filter((v) => v.choice === 1).length;
          result = "Sim • " + yes + " | Não • " + (votes.length - yes);
        } else {
          let winners = await this.db.drawWinner.findMany({
            where: { ruleId: r.id },
          });
          if (!winners.length && votes.length) {
            const ids = draw(votes, r.value!);
            await this.db.drawWinner.createMany({
              data: ids.map((discordId) => ({ ruleId: r.id, discordId })),
            });
            winners = ids.map((discordId) => ({ ruleId: r.id, discordId }));
          }
          result = winners.length
            ? "Vencedores • " +
              winners.map((w) => "<@" + w.discordId + ">").join(", ")
            : "Nenhuma participação.";
        }
        const message = await target().messages.fetch(runtime.messageId);
        await message.edit({
          content: r.label + " • Encerrado",
          components: [],
          embeds: [{ description: result }],
          allowedMentions: noMentions,
        });
        return save("DONE");
      }
      if (runtime.messageId) return;
      const message = await publish(target(), c, r);
      return save(kind === "EMBED" ? "DONE" : "POSTED", 0, null, message.id);
    }
    if (kind === "NICK") {
      if (runtime.status !== "POSTED") {
        await g.members.me!.setNickname(r.label);
        return save("POSTED");
      }
      return;
    }
    if (kind === "COUNT") {
      const name = render(r.label!, g).slice(0, 96);
      if (target().name !== name) await target().setName(name);
      return save("READY", 12);
    }
    if (kind === "SCHEDULE" || kind === "REPEAT") {
      const m = await send(render(r.body!, g));
      return save(
        kind === "SCHEDULE" ? "DONE" : "READY",
        r.interval ?? 0,
        null,
        m.id,
      );
    }
    if (kind === "CLEAN_TIMER") {
      if (!c.has("CLEAN")) return;
      await target().bulkDelete(c.limit("CLEAN"), true);
      return save("READY", r.interval!);
    }
    if (feeds.has(kind)) {
      const post = await notice(r);
      const filter = c.one("NOTICE_FILTER")?.trigger;
      if (
        runtime.cursor &&
        post.key !== runtime.cursor &&
        post.link &&
        (!filter || post.title.toLowerCase().includes(filter.toLowerCase()))
      ) {
        const role = c.one("NOTICE_ROLE")?.roleId;
        const text = render(
          c.one("NOTICE_BODY")?.body ?? "{conteudo}",
          g,
          "",
          post.title,
        );
        await target().send({
          content: (role ? "<@&" + role + "> " : "") + text + "\n" + post.link,
          allowedMentions: role ? { roles: [role], parse: [] } : noMentions,
        });
      }
      return save("READY", 5, post.key);
    }
    if (kind === "SLA") {
      if (!c.has("TICKET")) return;
      const late = await this.db.guildTicket.findMany({
        where: {
          guildId: g.id,
          closedAt: null,
          alertedAt: null,
          assigneeId: null,
          createdAt: { lt: new Date(Date.now() - r.value! * 60000) },
        },
        take: 10,
      });
      for (const t of late) {
        if (!t.threadId) continue;
        const answer = await this.db.guildTicketMessage.findFirst({
          where: { ticketId: t.id, discordId: { not: t.discordId } },
        });
        if (!answer)
          await send("Atendimento sem resposta • <#" + t.threadId + ">");
        await this.db.guildTicket.update({
          where: { id: t.id },
          data: { alertedAt: now },
        });
      }
      return;
    }
    const date = clockDate();
    if (runtime.cursor === date) return;
    if (kind === "AUTO_BACKUP") {
      await this.db.$transaction((tx) => snapshot(tx, g.id, "DAILY", date, c));
    } else if (kind === "BIRTHDAY") {
      const [, month, d] = date.split("-").map(Number);
      const people = await this.db.memberBirthday.findMany({
        where: { guildId: g.id, day: d!, month: month! },
      });
      for (const person of people) {
        const member = await g.members
          .fetch(person.discordId)
          .catch(() => null);
        if (member)
          await send(
            render(
              c.one("BIRTHDAY_STYLE")?.body ?? "Feliz aniversário, {membro}!",
              g,
              member.displayName,
            ),
          );
      }
    } else if (kind === "MONTHLY" && date.endsWith("-01")) {
      const until = new Date(date + "T03:00:00Z"),
        start = new Date(until);
      start.setUTCMonth(start.getUTCMonth() - 1);
      const { totals: t } = await summary(this.db, g.id, c, start, until);
      await send(
        "Resumo de " +
          clockDate(start).slice(0, 7) +
          " • " +
          (t.messages ?? 0) +
          " mensagens • " +
          (t.voice ?? 0) +
          " minutos em voz • " +
          (t.joins ?? 0) +
          " entradas • " +
          (t.leaves ?? 0) +
          " saídas.",
      );
    }
    return save("READY", 60, date);
  }
}
