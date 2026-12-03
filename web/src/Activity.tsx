import { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Filter,
  RefreshCw,
  Search,
} from "lucide-react";
import { activityCategories, describeActivity } from "../../src/activity";
import type { PortalEvent } from "../../src/portal/contracts";
import { api, errorMessage } from "./api";

const time = (value: string) =>
  new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
export function RecentActivity({ events }: { events: PortalEvent[] }) {
  if (!events.length)
    return (
      <div className="empty-inline">
        <Activity size={24} />
        <p>Os próximos eventos aparecerão aqui.</p>
      </div>
    );
  return (
    <div className="activity-recent">
      {events.slice(0, 5).map((event) => {
        const description = describeActivity(event.action);
        return (
          <article key={event.id}>
            <span className={`activity-mark ${description.category}`}>
              <Activity size={16} />
            </span>
            <div>
              <strong>{description.label}</strong>
              <p>{event.detail}</p>
              <small>
                {event.author}
                {event.guildName ? ` · ${event.guildName}` : ""}
              </small>
              <time dateTime={event.createdAt}>{time(event.createdAt)}</time>
            </div>
          </article>
        );
      })}
    </div>
  );
}

interface Result {
  events: PortalEvent[];
  total: number;
  page: number;
  pageSize: number;
}
export function ActivityPage() {
  const [data, setData] = useState<Result>(),
    [error, setError] = useState("");
  const [query, setQuery] = useState(""),
    [category, setCategory] = useState("all"),
    [days, setDays] = useState("0"),
    [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(
      () => {
        const params = new URLSearchParams({
          q: query,
          category,
          days,
          page: String(page),
        });
        void api<Result>(`/activity?${params}`)
          .then((result) => {
            if (active) {
              setData(result);
              setError("");
            }
          })
          .catch((failure) => {
            if (active) setError(errorMessage(failure));
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, category, days, page, revision]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 25));
  return (
    <div className="activity-page">
      <section className="activity-intro panel">
        <span className="management-symbol">
          <Activity size={25} />
        </span>
        <div>
          <span className="eyebrow">HISTÓRICO DO PORTAL</span>
          <h2>Quem fez o quê, e quando.</h2>
          <p>
            Consulte acessos, mudanças e operações com o responsável e o
            servidor de cada evento.
          </p>
        </div>
        <button
          className="button secondary"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw size={16} className={loading ? "spin" : ""} />
          Atualizar histórico
        </button>
      </section>
      <section className="panel activity-records">
        <div className="activity-filters">
          <label className="search-field">
            <Search size={18} />
            <input
              aria-label="Buscar na atividade"
              placeholder="Responsável, descrição ou servidor…"
              maxLength={100}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            <span>Categoria</span>
            <select
              aria-label="Categoria da atividade"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                setPage(1);
              }}
            >
              {Object.entries(activityCategories).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Período</span>
            <select
              aria-label="Período da atividade"
              value={days}
              onChange={(event) => {
                setDays(event.target.value);
                setPage(1);
              }}
            >
              <option value="0">Todo o histórico</option>
              <option value="1">Últimas 24 horas</option>
              <option value="7">Últimos 7 dias</option>
              <option value="30">Últimos 30 dias</option>
            </select>
          </label>
        </div>
        <div className="records-caption">
          <span>
            <Filter size={14} />
            {data?.total ?? 0} eventos encontrados
          </span>
          <small>Horários no seu fuso local</small>
        </div>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {loading && (
          <p className="records-loading" role="status">
            Consultando histórico…
          </p>
        )}
        {data && (
          <div className="table-scroll">
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Data e hora</th>
                  <th>Ocorrência</th>
                  <th>Responsável</th>
                  <th>Servidor / contexto</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((event) => {
                  const description = describeActivity(event.action);
                  return (
                    <tr key={event.id}>
                      <td>
                        <time dateTime={event.createdAt}>
                          {time(event.createdAt)}
                        </time>
                        <code className="record-id" title={event.id}>
                          Evento {event.id.slice(-8)}
                        </code>
                      </td>
                      <td>
                        <span
                          className={`activity-category ${description.category}`}
                        >
                          {activityCategories[description.category]}
                        </span>
                        <strong>{description.label}</strong>
                        <p>{event.detail}</p>
                      </td>
                      <td>
                        <strong>{event.author}</strong>
                        <small>
                          {event.authorId
                            ? `Conta ${event.authorId.slice(-8)}`
                            : "Processo automático"}
                        </small>
                      </td>
                      <td>
                        <strong>
                          {event.guildName ??
                            (event.guildId ? "Servidor" : "Portal Nimbo")}
                        </strong>
                        <small>
                          {event.guildId ?? "Operação da conta ou do portal"}
                        </small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data && !data.events.length && !loading && (
          <div className="empty-state">
            <Search size={28} />
            <h3>Nenhum evento encontrado.</h3>
            <p>Ajuste os filtros para consultar outros registros.</p>
            <button
              className="button secondary"
              onClick={() => {
                setQuery("");
                setCategory("all");
                setDays("0");
                setPage(1);
              }}
            >
              Limpar filtros
            </button>
          </div>
        )}
        <div className="records-pagination">
          <span>
            Página {page} de {pages}
          </span>
          <div>
            <button
              className="button secondary small"
              aria-label="Página anterior de atividades"
              disabled={page <= 1 || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              <ArrowLeft size={16} />
              Anterior
            </button>
            <button
              className="button secondary small"
              aria-label="Próxima página de atividades"
              disabled={page >= pages || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              Próxima
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
