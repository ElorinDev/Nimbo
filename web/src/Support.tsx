import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Headphones,
  Plus,
  Search,
  RefreshCw,
  MessageSquare,
  Clock3,
  CheckCircle2,
  Inbox,
  UserCheck,
  Send,
  LockKeyhole,
  X,
  ChevronLeft,
} from "lucide-react";
import { can } from "../../src/admin-permissions";
import { supportCategories, supportStatuses } from "../../src/support";
import type {
  SupportDetail,
  SupportList,
  SupportMessageItem,
  SupportMessages,
  SupportStatusCode,
  SupportTicketItem,
} from "../../src/support";
import type { Overview } from "../../src/portal/contracts";
import { api, ApiError, errorMessage } from "./api";
import "./support.css";

const date = (value: string) =>
  new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const mergeMessages = (
  older: SupportMessageItem[],
  newer: SupportMessageItem[],
) =>
  [
    ...new Map(
      [...older, ...newer].map((message) => [message.id, message]),
    ).values(),
  ].sort((a, b) => a.id - b.id);
function Status({ code }: { code: SupportStatusCode }) {
  return (
    <span className={`support-status ${code.toLowerCase()}`}>
      {supportStatuses[code]}
    </span>
  );
}
export function Support({ overview }: { overview: Overview }) {
  const admin = overview.user.role === "ADMIN",
    access = overview.user.adminAccess;
  const [data, setData] = useState<SupportList>(),
    [detail, setDetail] = useState<SupportDetail>();
  const [selected, setSelected] = useState<number | null>(null),
    selectedRef = useRef<number | null>(null);
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState(""),
    [category, setCategory] = useState(""),
    [assignee, setAssignee] = useState("");
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [creating, setCreating] = useState(false);
  function choose(id: number | null) {
    selectedRef.current = id;
    setSelected(id);
    setDetail(undefined);
    setError("");
    setNotice("");
  }
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const result = await api<SupportList>(
          `/support?${new URLSearchParams({ q: query, status, category, assignee, page: String(page) })}`,
        );
        if (active) setData(result);
      } catch (failure) {
        if (active) setError(errorMessage(failure));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [query, status, category, assignee, page, revision]);
  const readDetail = useCallback(async (id: number) => {
    const next = await api<SupportDetail>(`/support/${id}`);
    if (selectedRef.current !== id) return;
    setDetail((previous) => {
      if (!previous || previous.ticket.id !== id) return next;
      if (previous.ticket.version > next.ticket.version) return previous;
      const hasEarlier =
        previous.messages[0] &&
        next.messages[0] &&
        previous.messages[0].id < next.messages[0].id;
      return {
        ...next,
        messages: mergeMessages(previous.messages, next.messages),
        nextBefore: hasEarlier ? previous.nextBefore : next.nextBefore,
      };
    });
  }, []);
  useEffect(() => {
    if (selected === null) return;
    let active = true;
    const load = () =>
      void readDetail(selected).catch((failure) => {
        if (active) setError(errorMessage(failure));
      });
    load();
    const timer = window.setInterval(load, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [selected, readDetail]);
  async function mutate(
    path: string,
    method: string,
    body: unknown,
    success: string,
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    const id = selectedRef.current;
    try {
      await api(path, method, body);
      setRevision((value) => value + 1);
      setNotice(success);
      if (id !== null)
        await readDetail(id).catch(() =>
          setError(
            "Alteração salva. Atualize a conversa para carregar o resultado.",
          ),
        );
      return true;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409 && id !== null)
        await readDetail(id).catch(() => {});
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function older() {
    if (!detail?.nextBefore) return;
    setBusy(true);
    setError("");
    const id = detail.ticket.id;
    try {
      const result = await api<SupportMessages>(
        `/support/${id}/messages?before=${detail.nextBefore}`,
      );
      if (selectedRef.current === id)
        setDetail((current) =>
          current
            ? {
                ...current,
                messages: mergeMessages(result.messages, current.messages),
                nextBefore: result.nextBefore,
              }
            : current,
        );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const changeFilter = (setter: (value: string) => void, value: string) => {
    setter(value);
    setPage(1);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="support-page">
      <section className="panel support-intro">
        <span className="support-intro-icon">
          <Headphones size={26} />
        </span>
        <div>
          <span className="eyebrow">
            {admin ? "CENTRAL DE ATENDIMENTO" : "SUPORTE NIMBO"}
          </span>
          <h2>
            {admin
              ? "Cada cliente, com a atenção que precisa."
              : "Conte com a equipe do Nimbo."}
          </h2>
          <p>
            {admin
              ? "Acompanhe solicitações, responsáveis e conversas em um só lugar."
              : "Abra uma solicitação e acompanhe as respostas da nossa equipe por aqui."}
          </p>
        </div>
        {!admin && (
          <button className="button primary" onClick={() => setCreating(true)}>
            <Plus size={17} />
            Novo chamado
          </button>
        )}
      </section>
      {data && (
        <div className="support-metrics">
          {(
            [
              { code: "OPEN", icon: Inbox },
              { code: "IN_PROGRESS", icon: MessageSquare },
              { code: "WAITING_CUSTOMER", icon: Clock3 },
              { code: "RESOLVED", icon: CheckCircle2 },
            ] as const
          ).map(({ code, icon: Icon }) => (
            <button
              key={code}
              className={`panel support-metric ${status === code ? "selected" : ""}`}
              onClick={() =>
                changeFilter(setStatus, status === code ? "" : code)
              }
              aria-pressed={status === code}
            >
              <span className={`support-metric-icon ${code.toLowerCase()}`}>
                <Icon size={21} />
              </span>
              <span>{supportStatuses[code]}</span>
              <strong>{data.summary[code]}</strong>
            </button>
          ))}
        </div>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="billing-success" role="status">
          {notice}
        </div>
      )}
      <div className="support-filters">
        <label className="search-field">
          <Search size={18} />
          <input
            aria-label="Buscar chamado"
            placeholder={
              admin ? "Número, assunto ou cliente…" : "Número ou assunto…"
            }
            value={query}
            maxLength={100}
            onChange={(event) => changeFilter(setQuery, event.target.value)}
          />
        </label>
        <label>
          Situação
          <select
            value={status}
            onChange={(event) => changeFilter(setStatus, event.target.value)}
          >
            <option value="">Todas as situações</option>
            {Object.entries(supportStatuses).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Categoria
          <select
            value={category}
            onChange={(event) => changeFilter(setCategory, event.target.value)}
          >
            <option value="">Todos os assuntos</option>
            {Object.entries(supportCategories).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {admin && (
          <label>
            Responsável
            <select
              value={assignee}
              onChange={(event) =>
                changeFilter(setAssignee, event.target.value)
              }
            >
              <option value="">Toda a equipe</option>
              <option value="mine">Meus atendimentos</option>
              <option value="unassigned">
                Sem responsável ({data?.summary.unassigned ?? 0})
              </option>
              {data?.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div
        className={`support-workspace ${selected !== null ? "has-selection" : ""}`}
      >
        <section className="panel support-inbox" aria-label="Lista de chamados">
          <header>
            <div>
              <h2>{admin ? "Caixa de entrada" : "Meus chamados"}</h2>
              <span>
                {data
                  ? `${data.total} ${data.total === 1 ? "solicitação" : "solicitações"}`
                  : "Carregando…"}
                {loading && data && " · Atualizando"}
              </span>
            </div>
            <button
              className="icon-button"
              aria-label="Atualizar chamados"
              disabled={loading}
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw size={18} className={loading ? "spin" : ""} />
            </button>
          </header>
          {data?.tickets.map((ticket) => (
            <button
              className={`support-ticket-row ${selected === ticket.id ? "selected" : ""}`}
              key={ticket.id}
              aria-label={`Abrir chamado ${ticket.id}: ${ticket.subject}`}
              aria-pressed={selected === ticket.id}
              onClick={() => choose(ticket.id)}
              disabled={busy}
            >
              <div>
                <span className="support-number">#{ticket.id}</span>
                <Status code={ticket.statusCode} />
              </div>
              <strong>{ticket.subject}</strong>
              <span>
                {admin
                  ? ticket.client.name
                  : supportCategories[ticket.categoryCode]}
              </span>
              <small>
                {ticket.guild?.name ?? "Conta Nimbo"}
                {ticket.guild?.premium && <b>Premium</b>}
              </small>
              <footer>
                <span>
                  <UserCheck size={13} />
                  {ticket.assignee?.name ?? "Sem responsável"}
                </span>
                <time dateTime={ticket.updatedAt}>
                  {date(ticket.updatedAt)}
                </time>
              </footer>
            </button>
          ))}
          {data && !data.tickets.length && (
            <div className="support-empty">
              <Inbox size={32} />
              <h3>Nenhum chamado por aqui.</h3>
              <p>
                {query || status || category || assignee
                  ? "Ajuste os filtros para encontrar outras solicitações."
                  : admin
                    ? "As solicitações abertas pelos clientes aparecerão nesta lista."
                    : "Use Novo chamado quando precisar de ajuda com o Nimbo."}
              </p>
            </div>
          )}
          <div className="support-pagination">
            <span>
              Página {page} de {pages}
            </span>
            <div>
              <button
                className="button secondary small"
                disabled={page <= 1 || loading}
                onClick={() => setPage((value) => value - 1)}
              >
                Anterior
              </button>
              <button
                className="button secondary small"
                disabled={page >= pages || loading}
                onClick={() => setPage((value) => value + 1)}
              >
                Próxima
              </button>
            </div>
          </div>
        </section>
        {selected !== null ? (
          detail ? (
            <TicketDetail
              key={detail.ticket.id}
              detail={detail}
              admin={admin}
              userId={overview.user.id}
              canReply={can(access, "SUPPORT_REPLY")}
              canAssign={can(access, "SUPPORT_ASSIGN")}
              agents={data?.agents ?? []}
              busy={busy}
              onClose={() => choose(null)}
              onOlder={older}
              onMutate={mutate}
            />
          ) : (
            <section className="panel support-detail-loading">
              <RefreshCw className="spin" />
              <p>Carregando atendimento…</p>
              <button className="button secondary" onClick={() => choose(null)}>
                Voltar para chamados
              </button>
            </section>
          )
        ) : (
          <section className="panel support-welcome">
            <MessageSquare size={38} />
            <h2>Uma conversa por vez.</h2>
            <p>
              Selecione um chamado para consultar a conversa, acompanhar a
              situação e dar continuidade ao atendimento.
            </p>
          </section>
        )}
      </div>
      {creating && (
        <NewTicket
          guilds={overview.guilds}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            choose(id);
            setPage(1);
            setQuery("");
            setStatus("");
            setCategory("");
            setRevision((value) => value + 1);
            setNotice(
              "Chamado aberto. Você pode acompanhar as respostas nesta conversa.",
            );
          }}
        />
      )}
    </div>
  );
}

function TicketDetail({
  detail,
  admin,
  userId,
  canReply,
  canAssign,
  agents,
  busy,
  onClose,
  onOlder,
  onMutate,
}: {
  detail: SupportDetail;
  admin: boolean;
  userId: string;
  canReply: boolean;
  canAssign: boolean;
  agents: SupportList["agents"];
  busy: boolean;
  onClose: () => void;
  onOlder: () => Promise<void>;
  onMutate: (
    path: string,
    method: string,
    body: unknown,
    success: string,
  ) => Promise<boolean>;
}) {
  const ticket = detail.ticket;
  const [publicDraft, setPublicDraft] = useState(""),
    [internalDraft, setInternalDraft] = useState(""),
    [internal, setInternal] = useState(false),
    [nextStatus, setNextStatus] = useState(ticket.statusCode),
    [nextAssignee, setNextAssignee] = useState(ticket.assignee?.id ?? "");
  useEffect(() => {
    setNextStatus(ticket.statusCode);
    setNextAssignee(ticket.assignee?.id ?? "");
  }, [ticket.statusCode, ticket.assignee?.id]);
  const canWork =
      !admin || canAssign || (canReply && ticket.assignee?.id === userId),
    resolved = ticket.statusCode === "RESOLVED";
  const base = `/support/${ticket.id}`;
  const body = internal ? internalDraft : publicDraft;
  const setBody = internal ? setInternalDraft : setPublicDraft;
  async function send(event: FormEvent) {
    event.preventDefault();
    if (
      await onMutate(
        `${base}/${internal ? "notes" : "messages"}`,
        "POST",
        { body, version: ticket.version },
        internal ? "Anotação interna registrada." : "Mensagem enviada.",
      )
    )
      setBody("");
  }
  return (
    <section
      className="panel support-detail"
      aria-label={`Atendimento ${ticket.id}`}
    >
      <header className="support-detail-heading">
        <div>
          <span className="support-number">CHAMADO #{ticket.id}</span>
          <h2>{ticket.subject}</h2>
          <Status code={ticket.statusCode} />
        </div>
        <button
          className="icon-button"
          aria-label="Voltar para chamados"
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </header>
      <div className="support-context">
        <div>
          <span>Cliente</span>
          <strong>{ticket.client.name}</strong>
          {admin && (
            <small>
              {ticket.client.email ??
                (ticket.client.discordUsername
                  ? `@${ticket.client.discordUsername}`
                  : "Conta Discord")}
            </small>
          )}
        </div>
        <div>
          <span>Servidor</span>
          <strong>{ticket.guild?.name ?? "Conta Nimbo"}</strong>
          {ticket.guild && (
            <small className={ticket.guild.premium ? "support-premium" : ""}>
              {ticket.guild.planName} · {ticket.guild.id}
            </small>
          )}
        </div>
        <div>
          <span>Categoria</span>
          <strong>{supportCategories[ticket.categoryCode]}</strong>
          <small>Aberto em {date(ticket.createdAt)}</small>
        </div>
        <div>
          <span>Responsável</span>
          <strong>{ticket.assignee?.name ?? "Aguardando atribuição"}</strong>
          {ticket.assignee && !ticket.assignee.available && (
            <small className="support-unavailable">
              Responsável indisponível para responder
            </small>
          )}
          {ticket.resolvedAt && (
            <small>Resolvido em {date(ticket.resolvedAt)}</small>
          )}
        </div>
      </div>
      {admin && (
        <div className="support-controls">
          {canReply && !ticket.assignee && !resolved && (
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                void onMutate(
                  `${base}/claim`,
                  "POST",
                  { version: ticket.version },
                  "Atendimento assumido.",
                )
              }
            >
              <UserCheck size={16} />
              Assumir atendimento
            </button>
          )}
          {canAssign && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void onMutate(
                  base,
                  "PATCH",
                  { version: ticket.version, assigneeId: nextAssignee || null },
                  "Responsável atualizado.",
                );
              }}
            >
              <label>
                Responsável pelo chamado
                <select
                  value={nextAssignee}
                  onChange={(event) => setNextAssignee(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Sem responsável</option>
                  {ticket.assignee &&
                    !agents.some(
                      (agent) => agent.id === ticket.assignee!.id,
                    ) && (
                      <option value={ticket.assignee.id} disabled>
                        {ticket.assignee.name} · indisponível
                      </option>
                    )}
                  {agents.map((agent) => (
                    <option value={agent.id} key={agent.id}>
                      {agent.name} · {agent.roleName}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button secondary small"
                disabled={busy || nextAssignee === (ticket.assignee?.id ?? "")}
              >
                Atribuir
              </button>
            </form>
          )}
          {canWork && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void onMutate(
                  base,
                  "PATCH",
                  { version: ticket.version, statusCode: nextStatus },
                  "Situação atualizada.",
                );
              }}
            >
              <label>
                Situação do chamado
                <select
                  value={nextStatus}
                  onChange={(event) =>
                    setNextStatus(event.target.value as SupportStatusCode)
                  }
                  disabled={busy}
                >
                  {Object.entries(supportStatuses).map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button secondary small"
                disabled={busy || nextStatus === ticket.statusCode}
              >
                Salvar situação
              </button>
            </form>
          )}
          {!canWork && (
            <p>
              {canReply
                ? "Assuma um chamado sem responsável para responder. A Gerência pode redistribuir os atendimentos."
                : "Seu cargo permite consultar este atendimento."}
            </p>
          )}
        </div>
      )}
      <div className="support-conversation" aria-label="Conversa do chamado">
        {detail.nextBefore && (
          <button
            className="button secondary small support-older"
            disabled={busy}
            onClick={() => void onOlder()}
          >
            Carregar mensagens anteriores
          </button>
        )}
        {detail.messages.map((message) => (
          <article
            key={message.id}
            className={`support-message ${message.kind === "INTERNAL" ? "internal" : message.author.staff ? "staff" : "customer"}`}
          >
            <header>
              <strong>{message.author.name}</strong>
              <span>
                {message.kind === "INTERNAL" ? (
                  <>
                    <LockKeyhole size={12} />
                    Anotação interna
                  </>
                ) : message.author.staff ? (
                  "Equipe Nimbo"
                ) : (
                  "Cliente"
                )}
              </span>
              <time dateTime={message.createdAt}>
                {date(message.createdAt)}
              </time>
            </header>
            <p>{message.body}</p>
          </article>
        ))}
      </div>
      {resolved && (
        <div className="support-resolved">
          <CheckCircle2 size={19} />
          <span>Este atendimento foi resolvido.</span>
          {canWork && (
            <button
              className="button secondary small"
              disabled={busy}
              onClick={() =>
                void onMutate(
                  base,
                  "PATCH",
                  { version: ticket.version, statusCode: "OPEN" },
                  "Chamado reaberto.",
                )
              }
            >
              Reabrir chamado
            </button>
          )}
        </div>
      )}
      {canWork && (
        <div className="support-composer">
          {admin && canReply && (
            <div className="support-compose-options">
              <button
                type="button"
                className={!internal ? "selected" : ""}
                disabled={busy || resolved}
                aria-pressed={!internal}
                onClick={() => setInternal(false)}
              >
                <MessageSquare size={15} />
                Resposta ao cliente
              </button>
              <button
                type="button"
                className={internal ? "selected" : ""}
                disabled={busy}
                aria-pressed={internal}
                onClick={() => setInternal(true)}
              >
                <LockKeyhole size={15} />
                Anotação interna
              </button>
            </div>
          )}
          {(!resolved || (internal && admin && canReply)) &&
            (!admin || canReply) && (
              <form onSubmit={(event) => void send(event)}>
                <label>
                  {internal
                    ? "Anotação interna — visível apenas à equipe"
                    : admin
                      ? "Sua resposta ao cliente"
                      : "Sua mensagem"}
                  <textarea
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    required
                    maxLength={4000}
                    rows={4}
                    disabled={busy}
                    placeholder={
                      internal
                        ? "Registre informações úteis para a equipe…"
                        : "Escreva sua mensagem…"
                    }
                  />
                </label>
                <div>
                  <small>
                    {body.length}/4.000
                    {admin &&
                      !internal &&
                      " · Ao responder, o chamado aguarda o cliente."}
                  </small>
                  <button
                    className="button primary"
                    disabled={busy || !body.trim()}
                  >
                    {internal ? <LockKeyhole size={16} /> : <Send size={16} />}
                    {busy
                      ? "Salvando…"
                      : internal
                        ? "Salvar anotação"
                        : "Enviar mensagem"}
                  </button>
                </div>
              </form>
            )}
          {!admin && !resolved && (
            <button
              className="button secondary small"
              disabled={busy}
              onClick={() =>
                void onMutate(
                  base,
                  "PATCH",
                  { version: ticket.version, statusCode: "RESOLVED" },
                  "Chamado marcado como resolvido.",
                )
              }
            >
              <CheckCircle2 size={15} />
              Marcar como resolvido
            </button>
          )}
        </div>
      )}
      <button
        className="button secondary small support-back"
        onClick={onClose}
        disabled={busy}
      >
        <ChevronLeft size={15} />
        Voltar para chamados
      </button>
    </section>
  );
}
function NewTicket({
  guilds,
  onClose,
  onCreated,
}: {
  guilds: Overview["guilds"];
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const result = await api<{ id: number }>("/support", "POST", body);
      onCreated(result.id);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="modal support-new"
      aria-labelledby="support-new-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id="support-new-title">Novo chamado</h2>
        <button
          className="icon-button"
          aria-label="Fechar novo chamado"
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>
      <p>
        Conte o que aconteceu. Sua solicitação será acompanhada pela equipe do
        Nimbo.
      </p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Assunto
          <input
            name="subject"
            required
            minLength={5}
            maxLength={120}
            placeholder="Resuma o motivo do contato"
            disabled={busy}
            autoFocus
          />
        </label>
        <div className="support-new-grid">
          <label>
            Categoria
            <select name="categoryCode" required disabled={busy}>
              <option value="">Selecione o assunto</option>
              {Object.entries(supportCategories).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Servidor relacionado
            <select name="guildId" disabled={busy}>
              <option value="">Minha conta / assunto geral</option>
              {guilds.map((guild) => (
                <option key={guild.id} value={guild.id}>
                  {guild.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Descreva sua solicitação
          <textarea
            name="message"
            required
            maxLength={4000}
            rows={5}
            placeholder="Explique sua dúvida ou problema e o que você já tentou."
            disabled={busy}
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-footer">
          <button
            type="button"
            className="button secondary"
            onClick={onClose}
            disabled={busy}
          >
            Cancelar
          </button>
          <button className="button primary" disabled={busy}>
            <Send size={16} />
            {busy ? "Abrindo chamado…" : "Abrir chamado"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
