import { useState, useEffect, useCallback } from "react";
import type { FormEvent } from "react";
import {
  SlidersHorizontal,
  Plus,
  Check,
  Archive,
  BarChart3,
  MessagesSquare,
} from "lucide-react";
import { modules, inherited, limitLabel } from "../../src/community/modules";
import { api, apiBase, errorMessage } from "./api";
import type { PortalGuild } from "../../src/portal/contracts";
import "./community.css";

interface Item {
  id: string;
  name: string;
  safe?: boolean;
}
interface Rule {
  id: string;
  featureCode: string;
  label: string | null;
  channelId: string | null;
  roleId: string | null;
  trigger: string | null;
  body: string | null;
  value: number | null;
  interval: number | null;
  endsAt: string | null;
  startsAt: string | null;
  status: string;
  enabled: boolean;
}
interface Stats {
  totals: Record<string, number>;
  peak: number | null;
  series: Record<string, Record<string, number>>;
  balances: { member: string; points: number }[];
  ranking: { member: string; points: number }[];
  moderation: {
    id: string;
    discordId: string;
    kind: string;
    createdAt: string;
    detail: string | null;
  }[];
  agents: {
    minutes: number | null;
    assigneeId: string | null;
    _avg: { rating: number | null };
    _count: { id: number };
  }[];
  entries: {
    label: string;
    _count: { votes: number };
    winners: { discordId: string }[];
  }[];
  tickets: {
    id: string;
    category: string;
    discordId: string;
    closedAt: string | null;
  }[];
}
interface Data {
  options: { channels: Item[]; roles: Item[] };
  membersEnabled: boolean;
  contentEnabled: boolean;
  rules: Rule[];
  sets: (Item & { kind: string })[];
  stats: Stats;
}
const names: Record<string, string> = {
  channelId: "Canal",
  roleId: "Cargo",
  body: "Mensagem",
  label: "Nome",
  value: "Quantidade",
  trigger: "Termo",
  interval: "Intervalo em minutos",
  startsAt: "Início",
  endsAt: "Encerramento",
  reward: "Prêmio em moedas",
};
const hints: Record<string, string> = {
  YOUTUBE: "ID do canal (UC…)",
  TWITCH: "Login do canal",
  RSS: "URL HTTPS cadastrada",
  COMMAND: "Comando sem prefixo",
  THEME: "Cor #18bed0",
  HOURS: "Horário de Brasília (09-18)",
  COUNT: "Ex.: Membros • {total}",
  TICKET_FORM: "Nome exato da categoria",
  LEVEL_ROLE: "Nível mínimo",
  GIVEAWAY: "Ganhadores",
  MULTIPLIER: "Fator de 1 a 10",
  QUEST: "Meta diária de XP",
  SLA: "Prazo em minutos",
  TEMP_ROLE: "Duração em minutos",
  WORD: "Palavra bloqueada",
  REPEAT_SPAM: "Repetições em 30 segundos",
  RAID_WINDOW: "Segundos (1 a 60)",
  RAID_LOCK: "Pausa em minutos (1 a 1.440)",
  VERIFY_AGE: "Idade mínima em dias",
  SPAM: "Mensagens por 10 segundos",
  RAID: "Entradas por 10 segundos",
  YOUNG: "Idade mínima em dias",
  AUTO_PUNISH: "Advertências em 24 horas",
  STORE: "Preço em moedas",
  BUY_ROLE: "Preço em moedas",
  ROLE_CONDITION: "Idade mínima em dias",
};
const memberCodes = [
  "WELCOME",
  "WELCOME_CARD",
  "GOODBYE",
  "DM",
  "AUTO_ROLE",
  "ROLE_CONDITION",
  "TEMP_ROLE",
  "YOUNG",
  "RAID",
  "RAID_WINDOW",
  "RAID_LOCK",
  "GROWTH",
  "LOG",
];
function field(code: string, key: string, data: Data, optional = false) {
  const type = ["value", "reward", "interval"].includes(key)
    ? "number"
    : key.endsWith("At")
      ? "datetime-local"
      : "text";
  const label = names[key];
  const hint = hints[code];
  const title =
    hint &&
    (key === "trigger" ||
      key === "value" ||
      (key === "label" && ["COUNT", "TICKET_FORM"].includes(code)))
      ? hint
      : label;
  const options =
    key === "channelId"
      ? data.options.channels
      : key === "roleId"
        ? data.options.roles
        : null;
  const safe =
    key === "roleId" &&
    [
      "ROLE_PANEL",
      "AUTO_ROLE",
      "ROLE_CONDITION",
      "LEVEL_ROLE",
      "TEMP_ROLE",
      "BUY_ROLE",
      "VERIFY",
    ].includes(code);
  return (
    <label key={key}>
      {title}
      {optional ? " (opcional)" : ""}
      {options ? (
        <select name={key} required defaultValue="">
          <option value="" disabled>
            Selecione
          </option>
          {options
            .filter((o) => !safe || o.safe)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
        </select>
      ) : key === "body" ? (
        <>
          <textarea
            name="body"
            required
            rows={3}
            maxLength={code === "TICKET_FORM" ? 45 : 1400}
          />
          <small>
            Variáveis disponíveis conforme o evento •{" "}
            {"{membro}, {servidor}, {total}, {conteudo}"}
          </small>
        </>
      ) : (
        <input
          name={key}
          type={type}
          required={!optional}
          min={key === "interval" ? 5 : 1}
          maxLength={key === "label" ? 70 : 190}
        />
      )}
    </label>
  );
}
export function Community({ guild }: { guild: PortalGuild }) {
  const root = "/guilds/" + guild.id + "/community";
  const [sample, setSample] = useState("");
  const [opened, setOpened] = useState(false);
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [secret, setSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [section, setSection] = useState("Funções");
  const [ticket, setTicket] = useState("");
  const [messages, setMessages] = useState<
    { id: string; body: string; discordId: string }[]
  >([]);
  const plan = guild.entitlement;
  const codes = Object.keys(modules).filter(
    (k) => plan.features.includes(k) && !inherited.has(k),
  );
  const groups = [...new Set(codes.map((k) => modules[k]!.group))];
  const [tab, setTab] = useState("");
  const group = groups.includes(tab) ? tab : groups[0];
  const choices = codes.filter((k) => modules[k]!.group === group);
  const [selected, setSelected] = useState("");
  const code = choices.includes(selected) ? selected : (choices[0] ?? "");
  const spec = modules[code];
  const load = useCallback(async () => {
    const next = await api<Data>(root);
    setData(next);
  }, [root]);
  useEffect(() => {
    if (!opened) return;
    const update = () =>
      void load().catch((err) => {
        setError(errorMessage(err));
        setData(undefined);
      });
    update();
    const timer = window.setInterval(update, 60000);
    return () => window.clearInterval(timer);
  }, [opened, load]);
  const readTicket = useCallback(
    async (id: string) => {
      if (!id) return;
      const result = await api<typeof messages>(root + "/tickets/" + id);
      setMessages(result);
    },
    [root],
  );
  useEffect(() => {
    if (!ticket || !opened || section !== "Tickets") return;
    setMessages([]);
    const update = () =>
      void readTicket(ticket).catch((e) => {
        setMessages([]);
        setError(errorMessage(e));
      });
    update();
    const timer = window.setInterval(update, 15000);
    return () => window.clearInterval(timer);
  }, [ticket, readTicket, opened, section]);
  const rules = data?.rules ?? [];
  const active = (k: string) =>
    rules.some((r) => r.enabled && r.featureCode === k);
  const stats = data?.stats;
  async function submit(body: Record<string, unknown>, form?: HTMLFormElement) {
    setPending(true);
    setError("");
    setNotice("");
    setSecret("");
    try {
      const result = await api<{ key?: string }>(root, "POST", body);
      if (result.key) setSecret(result.key);
      await load();
      if (body.action === "reply") await readTicket(ticket);
      form?.reset();
      setSample("");
      setNotice(
        "Alteração registrada. O bot processa publicações em até um minuto.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  function form(action: string, other: Record<string, unknown> = {}) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const f = e.currentTarget;
      const fields = Object.fromEntries(new FormData(f));
      for (const k of ["startsAt", "endsAt"])
        if (fields[k]) fields[k] = new Date(String(fields[k])).toISOString();
      void submit({ ...fields, action, ...other }, f);
    };
  }
  return (
    <section className="panel community billing-editor">
      <div className="section-heading">
        <div>
          <h2>Funções da comunidade</h2>
          <p>
            {plan.planName} · {codes.length} recursos configuráveis
          </p>
        </div>
        <button
          type="button"
          className="button secondary"
          aria-expanded={opened}
          onClick={() => {
            setOpened(!opened);
            setSecret("");
          }}
        >
          <SlidersHorizontal size={17} />
          {opened ? "Recolher" : "Gerenciar"}
        </button>
      </div>
      {opened && (
        <>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="billing-success">
              <Check size={16} />
              {notice}
            </p>
          )}
          {secret && (
            <aside className="billing-warning">
              <div>
                Copie a chave agora e guarde em segurança. Use Authorization
                Bearer em{" "}
                <code>{location.origin}/api/integrations/community</code>. Use
                GET para API ou POST com o campo message em JSON para webhook.
                <pre>{secret}</pre>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setSecret("")}
                >
                  Ocultar
                </button>
              </div>
            </aside>
          )}
          {data && stats && (
            <>
              <div className="plan-cycles">
                {[
                  ["Funções", SlidersHorizontal],
                  ["Indicadores", BarChart3],
                  ["Tickets", MessagesSquare],
                  ["Cópias", Archive],
                ].map(([s, Icon]: any) => (
                  <button
                    key={s}
                    aria-pressed={s === section}
                    onClick={() => setSection(s)}
                  >
                    <Icon size={15} /> {s}
                  </button>
                ))}
              </div>
              {section === "Funções" && (
                <>
                  <div className="module-filters">
                    <label>
                      Categoria
                      <select
                        value={group}
                        onChange={(e) => {
                          setTab(e.target.value);
                          setSample("");
                          setSelected("");
                        }}
                      >
                        {groups.map((g) => (
                          <option key={g}>{g}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Função
                      <select
                        value={code}
                        onChange={(e) => {
                          setSelected(e.target.value);
                          setSample("");
                        }}
                      >
                        {choices.map((k) => (
                          <option value={k} key={k}>
                            {active(k) ? "✓ " : ""}
                            {modules[k]!.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {spec && (
                    <form
                      key={code}
                      onInput={(e) => {
                        const value = new FormData(e.currentTarget).get("body");
                        setSample(typeof value === "string" ? value : "");
                      }}
                      onSubmit={form("create", { featureCode: code })}
                    >
                      <fieldset>
                        <legend>{spec.name}</legend>
                        <p>
                          {spec.description}{" "}
                          {spec.unit &&
                            limitLabel(code, plan.limits[code] ?? spec.initial)}
                        </p>
                        {!data.membersEnabled && memberCodes.includes(code) && (
                          <p className="billing-warning">
                            Eventos de membros desativados na instalação.
                            Solicite a ativação ao operador.
                          </p>
                        )}
                        {!data.contentEnabled &&
                          [
                            "REPLY",
                            "WORD",
                            "INVITE",
                            "CONDITION",
                            "FILTER",
                            "COMMAND",
                            "TRANSCRIPT",
                            "DESK",
                          ].includes(code) && (
                            <p className="billing-warning">
                              A conexão não recebe conteúdo de mensagens.
                            </p>
                          )}
                        {code === "TICKET" && (
                          <p>
                            Use um canal onde a equipe possa gerenciar tópicos
                            privados. Avise os membros sobre o registro das
                            conversas antes de ativar a transcrição.
                          </p>
                        )}
                        {code === "CLEAN_TIMER" && (
                          <p className="billing-warning">
                            Este recurso apaga mensagens automaticamente.
                            Confira o canal antes de ativar.
                          </p>
                        )}
                        <div className="billing-form-grid">
                          {spec.fields.map((k) => field(code, k, data))}
                          {((code === "GIVEAWAY" &&
                            plan.features.includes("SCHEDULE_DRAW")) ||
                            (code === "POLL" &&
                              plan.features.includes("SCHEDULE_POLL"))) &&
                            field(code, "startsAt", data, true)}
                        </div>
                        {sample && spec.fields.includes("body") && (
                          <div className="message-preview">
                            <strong>Prévia do texto</strong>
                            <p>
                              {sample
                                .replaceAll("{membro}", "Ana")
                                .replaceAll("{servidor}", () => guild.name)
                                .replaceAll("{total}", String(guild.members))
                                .replaceAll(
                                  "{conteudo}",
                                  "Conteúdo de exemplo",
                                )}
                            </p>
                          </div>
                        )}
                        {spec.fields.some((f) => f.endsWith("At")) && (
                          <small>Datas no horário local do navegador.</small>
                        )}
                        <button
                          className="button primary"
                          disabled={
                            pending || (!spec.fields.length && active(code))
                          }
                        >
                          <Plus size={16} />
                          {!spec.fields.length ? "Ativar" : "Adicionar regra"}
                        </button>
                      </fieldset>
                    </form>
                  )}
                  {rules
                    .filter(
                      (row) =>
                        row.featureCode === code ||
                        !plan.features.includes(row.featureCode),
                    )
                    .map((row) => (
                      <div className="plan-resource" key={row.id}>
                        <div>
                          <strong>{modules[row.featureCode]?.name}</strong> ·{" "}
                          {row.status === "DONE"
                            ? "Concluída"
                            : row.status === "ERROR"
                              ? "Verifique permissões e integração"
                              : row.enabled
                                ? "Ativa"
                                : "Pausada"}
                          <p>
                            {[
                              row.label,
                              row.trigger,
                              row.body,
                              row.value,
                              row.interval,
                              data.options.channels.find(
                                (ch) => ch.id === row.channelId,
                              )?.name,
                              data.options.roles.find(
                                (r) => r.id === row.roleId,
                              )?.name,
                              row.startsAt &&
                                new Date(row.startsAt).toLocaleString(),
                              row.endsAt &&
                                new Date(row.endsAt).toLocaleString(),
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                          </p>
                        </div>
                        <button
                          disabled={pending}
                          className="button secondary"
                          onClick={() =>
                            void submit({ action: "remove", id: row.id })
                          }
                        >
                          Desativar
                        </button>
                      </div>
                    ))}
                  {active("ECON_ADMIN") && group === "Economia virtual" && (
                    <form onSubmit={form("balance")}>
                      <h3>Ajustar saldo</h3>
                      <label>
                        ID do membro
                        <input name="member" required pattern="[0-9]{17,20}" />
                      </label>
                      <label>
                        Crédito ou débito
                        <input name="amount" type="number" required />
                      </label>
                      <label>
                        Motivo
                        <input name="reason" required maxLength={150} />
                      </label>
                      <button className="button secondary" disabled={pending}>
                        Registrar ajuste
                      </button>
                    </form>
                  )}
                </>
              )}
              {section === "Indicadores" && (
                <>
                  <p>
                    Ative a coleta na categoria Relatórios e configurações para
                    acompanhar novos eventos.
                  </p>
                  <div className="billing-summary">
                    {[
                      ["Mensagens", "messages"],
                      ["Minutos em voz", "voice"],
                      ["Entradas", "joins"],
                      ["Saídas", "leaves"],
                    ].map(([title, key]) => (
                      <article key={key}>
                        <span>{title}</span>
                        <strong>{stats.totals[key!] ?? 0}</strong>
                      </article>
                    ))}
                  </div>
                  {stats.peak !== null && (
                    <p>Pico de mensagens às {stats.peak}h de Brasília</p>
                  )}
                  {Object.keys(stats.series)
                    .sort()
                    .reverse()
                    .slice(0, 31)
                    .map((date) => {
                      const d = stats.series[date]!;
                      return (
                        <div key={date} className="metric-line">
                          <span>{date}</span>
                          <meter
                            min="0"
                            max={Math.max(
                              1,
                              ...Object.values(stats.series).map(
                                (v) => v.messages ?? 0,
                              ),
                            )}
                            value={d.messages ?? 0}
                          />
                          <small>
                            {d.messages ?? 0} mensagens · +{d.joins ?? 0} / −
                            {d.leaves ?? 0} membros
                          </small>
                        </div>
                      );
                    })}
                  {active("PDF") && (
                    <a
                      href={apiBase + root + "/report.pdf"}
                      className="button secondary"
                    >
                      Exportar PDF
                    </a>
                  )}
                  {stats.balances.length > 0 && (
                    <h3>Maiores saldos virtuais</h3>
                  )}
                  {stats.balances.map((b) => (
                    <p key={b.member}>
                      {b.member} · {b.points} moedas
                    </p>
                  ))}
                  {stats.ranking.length > 0 && <h3>Ranking de XP</h3>}
                  {stats.ranking.map((r, i) => (
                    <p key={r.member}>
                      {i + 1}. {r.member} · {r.points} XP
                    </p>
                  ))}
                  {stats.moderation.length > 0 && (
                    <h3>Histórico de moderação</h3>
                  )}
                  {stats.moderation.map((r) => (
                    <p key={r.id}>
                      {new Date(r.createdAt).toLocaleString()} ·{" "}
                      {modules[r.kind]?.name} · {r.discordId} · {r.detail}
                    </p>
                  ))}
                  {stats.entries.map((e, i) => (
                    <p key={i}>
                      {e.label} · {e._count.votes} participações ·{" "}
                      {e.winners.map((w) => w.discordId).join(", ")}
                    </p>
                  ))}
                </>
              )}
              {section === "Tickets" && (
                <>
                  {stats.agents.map((a) => (
                    <p key={a.assigneeId ?? "none"}>
                      {a.assigneeId ?? "Sem responsável"} · {a._count.id}{" "}
                      tickets · Nota {a._avg.rating?.toFixed(1) ?? "—"}
                      {a.minutes !== null &&
                        " · Média de " + a.minutes + " min até o encerramento"}
                    </p>
                  ))}
                  {!active("DESK") ? (
                    <p>
                      O atendimento pelo portal precisa estar incluído no plano
                      e ativo.
                    </p>
                  ) : (
                    <>
                      <label>
                        Atendimento no Discord
                        <select
                          value={ticket}
                          onChange={(e) => setTicket(e.target.value)}
                        >
                          <option value="">Escolha o ticket</option>
                          {stats.tickets.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.category} · {t.discordId} ·{" "}
                              {t.closedAt ? "Encerrado" : "Aberto"}
                            </option>
                          ))}
                        </select>
                      </label>
                      {ticket &&
                        messages.map((m) => (
                          <p key={m.id}>
                            <strong>{m.discordId}</strong> {m.body}
                          </p>
                        ))}
                      {stats.tickets.some(
                        (t) => t.id === ticket && !t.closedAt,
                      ) && (
                        <form
                          key={ticket}
                          onSubmit={form("reply", { id: ticket })}
                        >
                          <label>
                            Resposta
                            <textarea required name="body" maxLength={1400} />
                          </label>
                          <button disabled={pending} className="button primary">
                            Responder no Discord
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </>
              )}
              {section === "Cópias" && (
                <>
                  <p>
                    Ative Backup ou Modelos em Relatórios e configurações. A
                    restauração substitui as regras permanentes deste servidor.
                    Não inclui chaves, sorteios, enquetes nem mensagens de envio
                    único.
                  </p>
                  {active("BACKUP") && (
                    <button
                      className="button secondary"
                      disabled={pending}
                      onClick={() => void submit({ action: "backup" })}
                    >
                      Criar cópia
                    </button>
                  )}
                  {active("TEMPLATE") && (
                    <form onSubmit={form("model")}>
                      <label>
                        Nome do modelo
                        <input required name="name" maxLength={65} />
                      </label>
                      <button disabled={pending} className="button secondary">
                        Salvar modelo
                      </button>
                    </form>
                  )}
                  {data.sets.map((s) => (
                    <div className="plan-resource" key={s.id}>
                      <span>{s.name}</span>
                      <button
                        className="button secondary"
                        disabled={pending}
                        onClick={() => {
                          if (
                            confirm(
                              "Substituir as regras permanentes por esta cópia?",
                            )
                          )
                            void submit({
                              action: "restore",
                              id: s.id,
                              confirm: true,
                            });
                        }}
                      >
                        Restaurar
                      </button>
                      {s.kind === "MODEL" && (
                        <button
                          className="button secondary"
                          disabled={pending}
                          onClick={() => {
                            if (confirm("Remover o modelo selecionado?"))
                              void submit({ action: "forget", id: s.id });
                          }}
                        >
                          Remover modelo
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
