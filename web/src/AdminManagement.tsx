import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Crown,
  Mail,
  Pencil,
  Search,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import type { Overview, PortalGuild } from "../../src/portal/contracts";
import { RecentActivity } from "./Activity";
import { can } from "../../src/admin-permissions";
import { PremiumRecovery } from "./PremiumRecovery";

type Customer = Overview["clients"][number];
const date = (value: string | null) =>
  value ? new Date(value).toLocaleDateString("pt-BR") : "Não registrado";
const initials = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
export function PlanTag({ guild }: { guild: PortalGuild }) {
  return (
    <span
      className={`status-tag ${guild.entitlement.premium ? "premium-tag" : "neutral"}`}
    >
      {guild.entitlement.premium && <Crown size={12} />}
      {guild.entitlement.premium ? guild.entitlement.planName : "Free"}
    </span>
  );
}
function Avatar({ guild }: { guild: PortalGuild }) {
  return guild.iconUrl ? (
    <img className="guild-avatar" src={guild.iconUrl} alt="" />
  ) : (
    <span className="guild-avatar fallback">{initials(guild.name)}</span>
  );
}

function ServerTable({
  guilds,
  clients,
  onEdit,
  onRecover,
}: {
  guilds: PortalGuild[];
  clients: Customer[];
  onEdit: (client: Customer) => void;
  onRecover?: (guild: PortalGuild) => void;
}) {
  return (
    <div className="table-scroll">
      <table className="admin-servers-table">
        <thead>
          <tr>
            <th>Servidor cliente</th>
            <th>Proprietário no Discord</th>
            <th>Plano</th>
            <th>Comunidade</th>
          </tr>
        </thead>
        <tbody>
          {guilds.map((guild) => {
            const owner = clients.find(
              (client) => client.id === guild.owner?.clientId,
            );
            return (
              <tr key={guild.id}>
                <td>
                  <div className="server-identity">
                    <Avatar guild={guild} />
                    <div>
                      <strong>{guild.name}</strong>
                      <code>{guild.id}</code>
                      <small>Cliente desde {date(guild.createdAt)}</small>
                    </div>
                  </div>
                </td>
                <td>
                  <strong>
                    {guild.owner?.name ??
                      (guild.owner
                        ? "Usuário do Discord"
                        : "Aguardando identificação")}
                  </strong>
                  <small>
                    {guild.owner
                      ? `Discord: ${guild.owner.discordId}`
                      : "Proprietário ainda não sincronizado"}
                  </small>
                  {owner ? (
                    <button
                      className="text-link owner-link"
                      onClick={() => onEdit(owner)}
                    >
                      Abrir cliente <ArrowRight size={12} />
                    </button>
                  ) : (
                    guild.owner && (
                      <small>Sem conta identificada no portal</small>
                    )
                  )}
                </td>
                <td>
                  <PlanTag guild={guild} />
                  <small>
                    {guild.entitlement.premium
                      ? `Vigência: ${date(guild.entitlement.paidUntil)}`
                      : "Recursos gratuitos"}
                  </small>
                  {onRecover && !guild.entitlement.premium && (
                    <button
                      className="button small secondary premium-recovery-trigger"
                      onClick={() => onRecover(guild)}
                      aria-label={`Recuperar Premium de ${guild.name}`}
                    >
                      <Crown size={14} /> Recuperar Premium
                    </button>
                  )}
                </td>
                <td>
                  <strong>
                    {guild.members?.toLocaleString("pt-BR") ?? "—"} membros
                  </strong>
                  <small>
                    {guild.installed ? "Bot instalado" : "Sem conexão atual"}
                  </small>
                  <small
                    title={guild.clients
                      .map((client) => client.name)
                      .join(", ")}
                  >
                    {guild.clients.length} conta(s) com acesso
                  </small>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AdminOverview({
  data,
  onEdit,
}: {
  data: Overview;
  onEdit: (client: Customer) => void;
}) {
  const premium = data.guilds.filter(
    (guild) => guild.entitlement.premium,
  ).length;
  const stats = [
    {
      label: "Servidores clientes",
      value: data.guilds.length,
      icon: Server,
      detail: "Comunidades acompanhadas",
    },
    {
      label: "Servidores Free",
      value: data.guilds.length - premium,
      icon: ShieldCheck,
      detail: "Acesso gratuito",
    },
    {
      label: "Servidores Premium",
      value: premium,
      icon: Crown,
      detail: "Assinatura com vigência ativa",
    },
    {
      label: "Clientes ativos",
      value: data.clients.filter((client) => client.active).length,
      icon: Users,
      detail: `${data.clients.length} contas cadastradas`,
    },
  ];
  return (
    <div className="admin-overview">
      <section className="admin-welcome">
        <div>
          <span className="eyebrow">CENTRAL DE OPERAÇÕES</span>
          <h2>Seus clientes, em um só lugar.</h2>
          <p>
            Acompanhe as comunidades, seus proprietários e a evolução dos planos
            do Nimbo.
          </p>
          <a href="#servers" className="button light">
            Ver servidores clientes <ArrowRight size={16} />
          </a>
        </div>
        <div className="admin-bot-state">
          <span
            className={`status-tag ${data.bot.online ? "green" : "neutral"}`}
          >
            <i />
            {data.bot.online ? "Nimbo conectado" : "Conexão pendente"}
          </span>
          <strong>
            {data.guilds.filter((guild) => guild.installed).length}
          </strong>
          <span>servidores com o bot identificado</span>
          <small>
            {data.bot.latency === null
              ? "Latência indisponível"
              : `Latência: ${Math.round(data.bot.latency)} ms`}
          </small>
        </div>
      </section>
      <div className="admin-metrics">
        {stats.map((stat) => (
          <article className="panel" key={stat.label}>
            <span className="metric-icon">
              <stat.icon size={21} />
            </span>
            <span>{stat.label}</span>
            <strong>{stat.value.toLocaleString("pt-BR")}</strong>
            <small>{stat.detail}</small>
          </article>
        ))}
      </div>
      <section className="panel management-table">
        <div className="section-heading">
          <div>
            <span className="eyebrow">BASE DE SERVIDORES</span>
            <h2>Servidores clientes</h2>
            <p>Proprietários, planos e contas com acesso ao portal.</p>
          </div>
          <a className="text-link" href="#servers">
            Ver todos <ArrowRight size={15} />
          </a>
        </div>
        {data.guilds.length ? (
          <ServerTable
            guilds={data.guilds.slice(0, 5)}
            clients={data.clients}
            onEdit={onEdit}
          />
        ) : (
          <div className="empty-inline">
            <Server size={26} />
            <p>
              Os servidores aparecerão quando os clientes adicionarem o Nimbo
              pelo Discord.
            </p>
          </div>
        )}
      </section>
      <div className="admin-lower-grid">
        <section className="panel">
          <div className="section-heading">
            <h2>Atividade recente</h2>
            <a href="#activity" className="text-link">
              Consultar histórico
            </a>
          </div>
          <RecentActivity events={data.events} />
        </section>
        <section className="panel admin-portfolio">
          <span className="management-symbol">
            <Users size={25} />
          </span>
          <h2>Carteira de clientes</h2>
          <p>
            <strong>
              {data.clients.filter((client) => !client.guildIds.length).length}
            </strong>{" "}
            clientes ainda sem servidor vinculado.
          </p>
          <p>
            <strong>
              {data.clients.filter((client) => !client.active).length}
            </strong>{" "}
            contas com acesso suspenso.
          </p>
          <a className="button secondary" href="#clients">
            Gerenciar clientes <ArrowRight size={16} />
          </a>
        </section>
      </div>
    </div>
  );
}

export function AdminServers({
  data,
  onEdit,
  onChanged,
}: {
  data: Overview;
  onEdit: (client: Customer) => void;
  onChanged: () => Promise<void>;
}) {
  const [query, setQuery] = useState(""),
    [plan, setPlan] = useState("all");
  const [recovery, setRecovery] = useState<PortalGuild>();
  const canRecover = can(data.user.adminAccess, "PREMIUM_RECOVER");
  const rows = data.guilds.filter(
    (guild) =>
      `${guild.name} ${guild.id} ${guild.owner?.name ?? ""} ${guild.owner?.discordId ?? ""} ${guild.clients.map((client) => client.name).join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (plan === "all" || guild.entitlement.premium === (plan === "premium")),
  );
  return (
    <div className="admin-server-page">
      <aside className="info-note">
        <ShieldCheck size={20} />
        <p>
          O proprietário é informado pelo Discord. As contas com acesso podem
          incluir gerentes do servidor. As configurações são feitas pelos
          clientes em seus próprios painéis.
        </p>
      </aside>
      <div className="list-toolbar management-filters">
        <label>
          <span>Buscar servidor</span>
          <span className="search-field">
            <Search size={18} />
            <input
              aria-label="Buscar servidores clientes"
              placeholder="Servidor, proprietário, cliente ou ID…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </span>
        </label>
        <label>
          <span>Plano</span>
          <select
            aria-label="Filtrar servidores por plano"
            value={plan}
            onChange={(event) => setPlan(event.target.value)}
          >
            <option value="all">Todos os planos</option>
            <option value="free">Somente Free</option>
            <option value="premium">Somente Premium</option>
          </select>
        </label>
      </div>
      <section className="panel management-table">
        <div className="section-heading">
          <div>
            <h2>Servidores clientes</h2>
            <p>
              {rows.length} de {data.guilds.length} servidores ·{" "}
              {data.guilds.filter((guild) => guild.entitlement.premium).length}{" "}
              Premium
            </p>
          </div>
        </div>
        {rows.length ? (
          <ServerTable
            guilds={rows}
            clients={data.clients}
            onEdit={onEdit}
            onRecover={canRecover ? setRecovery : undefined}
          />
        ) : (
          <div className="empty-state">
            <Search size={27} />
            <h3>Nenhum servidor encontrado.</h3>
            <p>Ajuste a busca ou o plano selecionado.</p>
          </div>
        )}
      </section>
      {recovery && canRecover && (
        <PremiumRecovery
          key={recovery.id}
          guild={recovery}
          onClose={() => setRecovery(undefined)}
          onSaved={onChanged}
        />
      )}
    </div>
  );
}

export function AdminClients({
  data,
  onEdit,
  canEdit = true,
}: {
  canEdit?: boolean;
  data: Overview;
  onEdit: (client: Customer) => void;
}) {
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [page, setPage] = useState(1);
  const filtered = data.clients.filter(
    (client) =>
      `${client.name} ${client.email ?? ""} ${client.id} ${client.discordId ?? ""} ${client.discordUsername ?? ""} ${client.phone ?? ""} ${client.company ?? ""} ${client.billingEmail ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (status === "all" || client.active === (status === "active")),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 12)),
    actualPage = Math.min(page, pages);
  return (
    <div className="admin-clients-page">
      <div className="list-toolbar management-filters">
        <label>
          <span>Buscar cliente</span>
          <span className="search-field">
            <Search size={18} />
            <input
              aria-label="Buscar cliente"
              placeholder="Nome, email, Discord, telefone ou ID…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </span>
        </label>
        <label>
          <span>Situação</span>
          <select
            aria-label="Filtrar clientes por estado"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">Todos os clientes</option>
            <option value="active">Contas ativas</option>
            <option value="inactive">Contas suspensas</option>
          </select>
        </label>
        <span className="management-filter-count" role="status">
          {filtered.length} {filtered.length === 1 ? "cliente" : "clientes"}
        </span>
      </div>
      <div className="customer-list">
        {filtered
          .slice((actualPage - 1) * 12, actualPage * 12)
          .map((client) => {
            const guilds = data.guilds.filter(
              (guild) =>
                client.guildIds.includes(guild.id) ||
                guild.owner?.clientId === client.id,
            );
            return (
              <article className="panel customer-card" key={client.id}>
                <header>
                  <span className="avatar">{initials(client.name)}</span>
                  <div className="customer-title">
                    <h2>{client.name}</h2>
                    <p>{client.email ?? "Email de acesso não informado"}</p>
                    <code>ID: {client.id}</code>
                  </div>
                  <span
                    className={`status-tag ${client.active ? "green" : "neutral"}`}
                  >
                    <i />
                    {client.active ? "Ativo" : "Suspenso"}
                  </span>
                  <button
                    className="button secondary small"
                    aria-label={`${canEdit ? "Editar cliente" : "Detalhes do cliente"} ${client.name}`}
                    onClick={() => onEdit(client)}
                  >
                    <Pencil size={15} />
                    {canEdit ? "Detalhes e edição" : "Detalhes"}
                  </button>
                </header>
                <div className="customer-data">
                  <div>
                    <span>
                      <ShieldCheck size={14} />
                      Identificação
                    </span>
                    <strong>
                      {client.discordLinked
                        ? client.discordUsername
                          ? `@${client.discordUsername}`
                          : "Discord vinculado"
                        : "Conta por email"}
                    </strong>
                    <small>
                      {client.discordId
                        ? `Discord: ${client.discordId}`
                        : "Sem vínculo com Discord"}
                    </small>
                    {client.company && (
                      <small>
                        <Building2 size={12} /> {client.company}
                      </small>
                    )}
                  </div>
                  <div>
                    <span>
                      <Mail size={14} />
                      Contato
                    </span>
                    <strong>{client.phone || "Telefone não informado"}</strong>
                    <small>
                      {client.billingEmail ?? "Email de cobrança não informado"}
                    </small>
                  </div>
                  <div>
                    <span>
                      <Server size={14} />
                      Servidores
                    </span>
                    <strong>
                      {guilds.length} vinculados ·{" "}
                      {
                        guilds.filter((guild) => guild.entitlement.premium)
                          .length
                      }{" "}
                      Premium
                    </strong>
                    <small>
                      {
                        guilds.filter(
                          (guild) => guild.owner?.clientId === client.id,
                        ).length
                      }{" "}
                      como proprietário
                    </small>
                    <small title={guilds.map((guild) => guild.name).join(", ")}>
                      {guilds
                        .slice(0, 2)
                        .map((guild) => guild.name)
                        .join(", ") || "Nenhum servidor vinculado"}
                      {guilds.length > 2 ? ` +${guilds.length - 2}` : ""}
                    </small>
                  </div>
                  <div>
                    <span>Relacionamento</span>
                    <strong>Desde {date(client.createdAt)}</strong>
                    <small>Último acesso: {date(client.lastLoginAt)}</small>
                  </div>
                </div>
              </article>
            );
          })}
      </div>
      {!filtered.length && (
        <section className="panel empty-state">
          <Users size={29} />
          <h3>Nenhum cliente encontrado.</h3>
          <p>
            Os clientes que entrarem pelo Discord aparecerão aqui. Você também
            pode cadastrar uma conta por email.
          </p>
        </section>
      )}
      <div className="records-pagination">
        <span>
          Página {actualPage} de {pages}
        </span>
        <div>
          <button
            className="button secondary small"
            disabled={actualPage === 1}
            onClick={() => setPage(actualPage - 1)}
          >
            <ArrowLeft size={15} />
            Anterior
          </button>
          <button
            className="button secondary small"
            disabled={actualPage === pages}
            onClick={() => setPage(actualPage + 1)}
          >
            Próxima
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
