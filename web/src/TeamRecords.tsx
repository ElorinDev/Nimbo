import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Check,
  Copy,
  LoaderCircle,
  X,
  Users,
  Inbox,
  Search,
  Eye,
  RotateCw,
  Ban,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type {
  IssuedTeamInvite,
  TeamInvite,
  TeamOverview,
  TeamRecords,
  TeamRequest,
} from "../../src/portal/team-contracts";
import type { TeamAction } from "./AdminAccess";
import { api, errorMessage } from "./api";

export const teamDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Não registrado";
export const teamInitials = (name: string) =>
  name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
const requestNames: Record<string, string> = {
  PENDING: "Aguardando aprovação",
  APPROVED: "Aprovada",
  REGISTERED: "Cadastro concluído",
  DECLINED: "Recusada",
};
const inviteNames = {
  active: "Válido",
  expired: "Expirado",
  used: "Utilizado",
  revoked: "Revogado",
};

export function Members({
  data,
  onDetail,
}: {
  data: TeamOverview;
  onDetail: (id: string) => void;
}) {
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [page, setPage] = useState(1);
  const rows = data.admins.filter(
    (item) =>
      `${item.name} ${item.email ?? ""} ${item.id}`
        .toLocaleLowerCase("pt-BR")
        .includes(query.trim().toLocaleLowerCase("pt-BR")) &&
      (status === "all" || item.active === (status === "active")),
  );
  const pages = Math.max(1, Math.ceil(rows.length / 12)),
    actualPage = Math.min(page, pages);
  return (
    <div className="team-records">
      <div className="list-toolbar">
        <SearchField
          value={query}
          label="Buscar membro da equipe"
          placeholder="Nome, email ou ID…"
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
        />
        <select
          aria-label="Filtrar membros por situação"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">Todos os membros</option>
          <option value="active">Somente ativos</option>
          <option value="suspended">Somente suspensos</option>
        </select>
      </div>
      <section className="panel table-panel">
        <div className="section-heading access-heading">
          <div>
            <h2>Membros da equipe</h2>
            <p>
              {rows.length} de {data.admins.length} membros · cargos e acessos
            </p>
          </div>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table className="team-members-table">
              <thead>
                <tr>
                  <th>Membro</th>
                  <th>Situação</th>
                  <th>Cadastro</th>
                  <th>Último acesso</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {rows
                  .slice((actualPage - 1) * 12, actualPage * 12)
                  .map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="team-person">
                          <span className="avatar">
                            {teamInitials(item.name)}
                          </span>
                          <div>
                            <strong>{item.name}</strong>
                            <small>{item.email ?? "Email não informado"}</small>
                            <span className="team-member-role">
                              {item.adminRoleName}
                            </span>
                            {item.id === data.currentUserId && (
                              <span className="team-self">Sua conta</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`status-tag ${item.active ? "green" : "neutral"}`}
                        >
                          {item.active ? "Ativo" : "Suspenso"}
                        </span>
                      </td>
                      <td>{teamDate(item.createdAt)}</td>
                      <td>
                        {item.lastLoginAt
                          ? teamDate(item.lastLoginAt)
                          : "Sem acesso registrado"}
                      </td>
                      <td>
                        <button
                          className="button secondary small"
                          aria-label={`Ver detalhes de ${item.name}`}
                          onClick={() => onDetail(item.id)}
                        >
                          <Eye size={15} />
                          Ver detalhes
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty members>
            Nenhum membro encontrado. Ajuste a busca ou a situação selecionada.
          </Empty>
        )}
      </section>
      <Pagination
        page={actualPage}
        pages={pages}
        total={rows.length}
        onPage={setPage}
      />
    </div>
  );
}

function useRecords<T>(
  kind: "requests" | "invites",
  status: string,
  query: string,
  page: number,
  revision: number,
  onPage: (page: number) => void,
) {
  const [data, setData] = useState<TeamRecords<T>>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setData(undefined);
    const timer = window.setTimeout(
      () => {
        const params = new URLSearchParams({
          status,
          q: query,
          page: String(page),
        });
        void api<TeamRecords<T>>(`/admin-access/${kind}?${params}`)
          .then((value) => {
            if (active) {
              const pages = Math.max(
                1,
                Math.ceil(value.total / value.pageSize),
              );
              if (value.page > pages) onPage(pages);
              else setData(value);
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
  }, [kind, status, query, page, revision, onPage]);
  return { data, error, loading };
}
export function Requests({
  revision,
  onAction,
  manage = true,
}: {
  manage?: boolean;
  revision: number;
  onAction: (action: TeamAction) => void;
}) {
  const [scope, setScope] = useState("pending"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1);
  const { data, error, loading } = useRecords<TeamRequest>(
    "requests",
    scope,
    query,
    page,
    revision,
    setPage,
  );
  return (
    <div className="team-records">
      <div className="list-toolbar">
        <SearchField
          value={query}
          label="Buscar solicitação"
          placeholder="Nome ou email do solicitante…"
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
        />
        <select
          aria-label="Filtrar solicitações"
          value={scope}
          onChange={(event) => {
            setScope(event.target.value);
            setPage(1);
          }}
        >
          <option value="pending">Aguardando aprovação</option>
          <option value="history">Histórico de solicitações</option>
        </select>
      </div>
      <section className="panel table-panel">
        <div className="section-heading access-heading">
          <div>
            <h2>
              {scope === "pending"
                ? "Solicitações pendentes"
                : "Histórico de solicitações"}
            </h2>
            <p>
              {scope === "pending"
                ? "Revise cada pedido antes de conceder acesso à administração."
                : "Aprovações, cadastros concluídos e solicitações recusadas."}
            </p>
          </div>
        </div>
        <RecordState
          error={error}
          loading={loading}
          empty={data?.items.length === 0}
          message={
            scope === "pending"
              ? "Tudo em dia. Nenhuma solicitação aguardando aprovação."
              : "Nenhuma solicitação encontrada no histórico."
          }
        >
          <div className="table-scroll">
            <table className="team-requests-table">
              <thead>
                <tr>
                  <th>Solicitante</th>
                  <th>Situação</th>
                  <th>Datas e responsável</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name}</strong>
                      <small>{item.email}</small>
                    </td>
                    <td>
                      <span
                        className={`status-tag ${item.status === "PENDING" ? "team-pending" : "neutral"}`}
                      >
                        {requestNames[item.status] ?? item.status}
                      </span>
                    </td>
                    <td>
                      <small>Pedido: {teamDate(item.createdAt)}</small>
                      {item.reviewedAt && (
                        <small>Revisão: {teamDate(item.reviewedAt)}</small>
                      )}
                      {item.reviewedBy && <small>Por {item.reviewedBy}</small>}
                    </td>
                    <td>
                      {item.status === "PENDING" && manage ? (
                        <div className="billing-row-actions">
                          <button
                            className="button primary small"
                            onClick={() =>
                              onAction({ kind: "approve", ...item })
                            }
                          >
                            <Check size={15} />
                            Aprovar
                          </button>
                          <button
                            className="button secondary small"
                            onClick={() =>
                              onAction({ kind: "reject", ...item })
                            }
                          >
                            <X size={15} />
                            Recusar
                          </button>
                        </div>
                      ) : (
                        <span className="muted">
                          {item.status === "PENDING"
                            ? "Somente consulta"
                            : "Revisada"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </RecordState>
      </section>
      {data && (
        <Pagination
          page={page}
          pages={Math.max(1, Math.ceil(data.total / data.pageSize))}
          total={data.total}
          onPage={setPage}
        />
      )}
    </div>
  );
}
export function Invites({
  revision,
  onAction,
  freshInvite,
  onCopy,
  manage = true,
}: {
  manage?: boolean;
  revision: number;
  onAction: (action: TeamAction) => void;
  freshInvite: IssuedTeamInvite | undefined;
  onCopy: () => void;
}) {
  const [status, setStatus] = useState("all"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1);
  const { data, error, loading } = useRecords<TeamInvite>(
    "invites",
    status,
    query,
    page,
    revision,
    setPage,
  );
  return (
    <div className="team-records">
      <div className="list-toolbar">
        <SearchField
          value={query}
          label="Buscar convite"
          placeholder="Nome ou email do destinatário…"
          onChange={(value) => {
            setQuery(value);
            setPage(1);
          }}
        />
        <select
          aria-label="Filtrar convites por situação"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">Todos os convites</option>
          {Object.entries(inviteNames).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <section className="panel table-panel">
        <div className="section-heading access-heading">
          <div>
            <h2>Convites administrativos</h2>
            <p>
              Acompanhe o convite mais recente de cada solicitação. Renovar
              invalida o link anterior.
            </p>
          </div>
        </div>
        <RecordState
          error={error}
          loading={loading}
          empty={data?.items.length === 0}
          message="Nenhum convite encontrado. Ao aprovar uma solicitação, o convite aparecerá aqui."
        >
          <div className="table-scroll">
            <table className="team-invites-table">
              <thead>
                <tr>
                  <th>Destinatário</th>
                  <th>Situação</th>
                  <th>Validade e emissão</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name}</strong>
                      <small>{item.email}</small>
                      <span className="team-member-role">
                        {item.adminRoleName}
                      </span>
                      {item.reviewedBy && (
                        <small>Revisão: {item.reviewedBy}</small>
                      )}
                    </td>
                    <td>
                      <span
                        className={`status-tag ${item.inviteStatus === "active" ? "green" : "neutral"}`}
                      >
                        {inviteNames[item.inviteStatus]}
                      </span>
                      {item.usedAt && (
                        <small>Uso: {teamDate(item.usedAt)}</small>
                      )}
                      {item.revokedAt && (
                        <small>Revogação: {teamDate(item.revokedAt)}</small>
                      )}
                    </td>
                    <td>
                      <small>Até {teamDate(item.expiresAt)}</small>
                      <small>
                        Emissão:{" "}
                        {item.issuedAt
                          ? teamDate(item.issuedAt)
                          : "Anterior a este registro"}
                      </small>
                    </td>
                    <td>
                      <div className="billing-row-actions">
                        {item.inviteStatus === "active" &&
                          freshInvite?.requestId === item.id &&
                          freshInvite.expiresAt === item.expiresAt &&
                          new Date(freshInvite.expiresAt) > new Date() && (
                            <button
                              className="button secondary small"
                              onClick={onCopy}
                            >
                              <Copy size={15} />
                              Copiar
                            </button>
                          )}
                        {manage &&
                          item.status === "APPROVED" &&
                          item.inviteStatus !== "used" && (
                            <button
                              className="button secondary small"
                              onClick={() =>
                                onAction({ kind: "renew", ...item })
                              }
                            >
                              <RotateCw size={15} />
                              Renovar
                            </button>
                          )}
                        {manage &&
                          ["active", "expired"].includes(item.inviteStatus) && (
                            <button
                              className="button danger-secondary small"
                              onClick={() =>
                                onAction({ kind: "revoke", ...item })
                              }
                            >
                              <Ban size={15} />
                              Revogar
                            </button>
                          )}
                        {item.inviteStatus === "used" && (
                          <span className="muted">Cadastro concluído</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </RecordState>
      </section>
      {data && (
        <Pagination
          page={page}
          pages={Math.max(1, Math.ceil(data.total / data.pageSize))}
          total={data.total}
          onPage={setPage}
        />
      )}
    </div>
  );
}
function SearchField({
  value,
  label,
  placeholder,
  onChange,
}: {
  value: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="search-field">
      <Search size={18} />
      <input
        aria-label={label}
        placeholder={placeholder}
        maxLength={100}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
function Empty({
  children,
  members = false,
}: {
  children: ReactNode;
  members?: boolean;
}) {
  return (
    <div className="empty-inline team-empty">
      {members ? <Users size={26} /> : <Inbox size={26} />}
      <p>{children}</p>
    </div>
  );
}
function RecordState({
  children,
  error,
  loading,
  empty,
  message,
}: {
  children: ReactNode;
  error: string;
  loading: boolean;
  empty: boolean;
  message: string;
}) {
  if (error && empty)
    return (
      <div className="form-error team-list-error" role="alert">
        {error} Uma nova consulta será feita automaticamente.
      </div>
    );
  if (loading && empty)
    return (
      <div className="team-list-loading" role="status">
        <LoaderCircle size={20} className="spin" />
        Carregando registros…
      </div>
    );
  if (empty) return <Empty>{message}</Empty>;
  return (
    <>
      {error && (
        <div className="form-error team-list-error" role="alert">
          {error} Uma nova consulta será feita automaticamente.
        </div>
      )}
      {children}
    </>
  );
}
function Pagination({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="records-pagination">
      <span>
        {total} registro(s) · Página {page} de {pages}
      </span>
      <div>
        <button
          className="button secondary small"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft size={15} />
          Anterior
        </button>
        <button
          className="button secondary small"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Próxima
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
