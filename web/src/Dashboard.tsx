import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  CreditCard,
  Check,
  ChevronRight,
  CircleHelp,
  Cloud,
  Command,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { api, ApiError, errorMessage } from "./api";
import { Updates, UpdateNotice, useUpdates } from "./Updates";
import { AdminAccess } from "./AdminAccess";
import { DiscordConnection } from "./DiscordConnection";
import { Billing } from "./Billing";
import { AccountForm, ClientDialog, SettingsForm } from "./forms";
import type {
  Overview,
  PortalEvent,
  PortalGuild,
  PortalUser,
} from "../../src/portal/contracts";

type Page =
  | "overview"
  | "servers"
  | "commands"
  | "clients"
  | "activity"
  | "account"
  | "billing"
  | "team"
  | "updates";
const pageNames: Record<Page, string> = {
  updates: "Atualizações",
  team: "Equipe administrativa",
  billing: "Planos e cobrança",
  overview: "Visão geral",
  servers: "Servidores",
  commands: "Configurações",
  clients: "Clientes",
  activity: "Atividade",
  account: "Minha conta",
};
const descriptions: Record<Page, string> = {
  updates: "Gerencie as versões do bot e do portal com segurança.",
  team: "Aprove solicitações e convide pessoas para administrar o Nimbo.",
  billing: "Planos por servidor, com acesso Free e assinatura Premium.",
  overview: "Tudo o que acontece nas suas comunidades, em um só lugar.",
  servers: "Suas comunidades conectadas ao Nimbo.",
  commands: "Deixe a experiência do Nimbo com a cara do seu servidor.",
  clients: "Gerencie contas e escolha quem pode configurar cada servidor.",
  activity: "Acompanhe os acessos e as alterações feitas no portal.",
  account: "Seus dados, suas preferências de acesso.",
};
const modeNames = {
  SLASH: "/ajuda",
  PREFIX: "Prefixo",
  BOTH: "Barra e prefixo",
};
const date = (value: string) =>
  new Date(value).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
const count = (value: number) => value.toLocaleString("pt-BR");
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

function currentPage(): Page {
  const value = window.location.hash.slice(1);
  return Object.hasOwn(pageNames, value) ? (value as Page) : "overview";
}

function GuildAvatar({ guild }: { guild: PortalGuild }) {
  return guild.iconUrl ? (
    <img className="guild-avatar" src={guild.iconUrl} alt="" />
  ) : (
    <span className="guild-avatar fallback">{initials(guild.name)}</span>
  );
}

function EmptyGuilds({
  invite,
  admin,
}: {
  invite: string | null;
  admin: boolean;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Server size={29} />
      </div>
      <h3>
        {admin
          ? "Um novo lar para o Nimbo."
          : "Seus servidores vão aparecer aqui."}
      </h3>
      <p>
        {admin
          ? "Adicione o bot à sua comunidade no Discord para começar a configurar tudo por aqui."
          : "Conecte seu Discord e adicione o Nimbo a uma comunidade que você pode gerenciar. Após confirmar a instalação, o servidor aparecerá aqui com o plano Free."}
      </p>
      {admin && invite && (
        <a
          className="button primary"
          href={invite}
          target="_blank"
          rel="noreferrer"
        >
          <Plus size={17} /> Adicionar servidor
        </a>
      )}
    </div>
  );
}

function EventList({
  events,
  full = false,
}: {
  events: PortalEvent[];
  full?: boolean;
}) {
  if (!events.length)
    return (
      <div className="empty-inline">
        <Activity size={26} />
        <p>As próximas alterações aparecerão aqui.</p>
      </div>
    );
  return (
    <div className={`event-list ${full ? "full" : ""}`}>
      {events.map((event) => (
        <div className="event-row" key={event.id}>
          <span
            className={`event-symbol ${event.action === "LOGIN" ? "purple" : ""}`}
          >
            {event.action === "LOGIN" ? (
              <UserRound size={17} />
            ) : (
              <Check size={17} />
            )}
          </span>
          <div>
            <p>{event.detail}</p>
            <span>{event.author}</span>
          </div>
          <time
            dateTime={event.createdAt}
            title={new Date(event.createdAt).toLocaleString("pt-BR")}
          >
            {full
              ? date(event.createdAt)
              : new Date(event.createdAt).toLocaleTimeString("pt-BR", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
          </time>
        </div>
      ))}
    </div>
  );
}

function Stat({
  icon: Icon,
  value,
  label,
  color = "blue",
}: {
  icon: LucideIcon;
  value: string;
  label: string;
  color?: string;
}) {
  return (
    <article className="stat-card">
      <span className={`stat-icon ${color}`}>
        <Icon size={21} />
      </span>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </article>
  );
}

export function Dashboard({
  user,
  onLogout,
}: {
  user: PortalUser;
  onLogout: () => void;
}) {
  const [data, setData] = useState<Overview>();
  const [page, setPage] = useState<Page>(currentPage);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedGuild, setSelectedGuild] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showClient, setShowClient] = useState(false);
  const [editingClient, setEditingClient] =
    useState<Overview["clients"][number]>();
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await api<Overview>("/overview"));
      setError("");
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) onLogout();
      else setError(errorMessage(failure));
    } finally {
      setRefreshing(false);
    }
  }, [onLogout]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    const update = () => {
      setPage(currentPage());
      setQuery("");
      setSidebarOpen(false);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const admin = user.role === "ADMIN";
  const updates = useUpdates(admin);
  useEffect(() => {
    if (!admin && page === "updates") window.location.hash = "overview";
  }, [admin, page]);
  const account = data?.user ?? user;
  const guild =
    data?.guilds.find((item) => item.id === selectedGuild) ?? data?.guilds[0];
  function configure(item: PortalGuild) {
    setSelectedGuild(item.id);
    window.location.hash = "commands";
  }
  async function saved(message: string) {
    await refresh();
    setToast(message);
  }
  async function logout() {
    try {
      await api("/auth/logout", "POST");
      onLogout();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }
  const mainNavigation: { page: Page; icon: LucideIcon }[] = [
    { page: "overview", icon: LayoutDashboard },
    { page: "servers", icon: Server },
    { page: "commands", icon: Settings2 },
    { page: "billing", icon: CreditCard },
  ];
  const filteredGuilds =
    data?.guilds.filter((item) =>
      `${item.name} ${item.id}`.toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  const filteredClients =
    data?.clients.filter(
      (item) =>
        `${item.name} ${item.email}`
          .toLowerCase()
          .includes(query.toLowerCase()) &&
        (statusFilter === "all" || item.active === (statusFilter === "active")),
    ) ?? [];

  return (
    <div className="workspace">
      {sidebarOpen && (
        <button
          className="sidebar-scrim"
          aria-label="Fechar navegação"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <a href="#overview" className="wordmark">
          <img src="/assets/nimbo-avatar.png" alt="" />
          <span>
            nimbo<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="workspace-label">
          <span className="workspace-icon">
            <ShieldCheck size={17} />
          </span>
          <div>
            <strong>{admin ? "Administração" : "Área do cliente"}</strong>
            <span>Portal de gerenciamento</span>
          </div>
        </div>
        <nav aria-label="Navegação principal">
          {mainNavigation.map((item) => (
            <a
              key={item.page}
              href={`#${item.page}`}
              className={page === item.page ? "active" : ""}
              aria-current={page === item.page ? "page" : undefined}
            >
              <item.icon size={19} />
              <span>{pageNames[item.page]}</span>
              {item.page === "servers" && data && (
                <span className="nav-count">{data.guilds.length}</span>
              )}
            </a>
          ))}
          {admin && (
            <>
              <span className="nav-label">ADMINISTRAÇÃO</span>
              <a href="#updates" className={page === "updates" ? "active" : ""}>
                <ArrowDownToLine size={19} />
                Atualizações
                {updates.status?.available && (
                  <span
                    className="update-dot"
                    aria-label="Nova versão disponível"
                  />
                )}
              </a>
              <a href="#team" className={page === "team" ? "active" : ""}>
                <ShieldCheck size={19} />
                Equipe administrativa
              </a>
              <a
                href="#clients"
                className={page === "clients" ? "active" : ""}
                aria-current={page === "clients" ? "page" : undefined}
              >
                <Users size={19} />
                Clientes
              </a>
            </>
          )}
          <a href="#activity" className={page === "activity" ? "active" : ""}>
            <Activity size={19} />
            Atividade
          </a>
        </nav>
        <div className="sidebar-bottom">
          <div className="bot-connection">
            <Cloud size={21} />
            <div>
              <strong>Nimbo Discord</strong>
              <span>
                <i
                  className={data?.bot.online ? "online-dot" : "offline-dot"}
                />
                {data?.bot.online ? "Conectado" : "Aguardando conexão"}
              </span>
            </div>
          </div>
          <a
            className={`account-link ${page === "account" ? "active" : ""}`}
            href="#account"
          >
            <span className="avatar small">{initials(account.name)}</span>
            <span>
              <strong>{account.name}</strong>
              <small>Minha conta</small>
            </span>
            <Settings2 size={16} />
          </a>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              aria-label="Abrir navegação"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={21} />
            </button>
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{pageNames[page]}</strong>
          </div>
          <div className="topbar-right">
            <span
              className={`connection-pill ${data?.bot.online ? "connected" : ""}`}
            >
              <i />
              {data?.bot.online ? "Bot online" : "Bot offline"}
            </span>
            <span className="topbar-divider" />
            <button
              className="icon-button"
              title="Sair do portal"
              aria-label="Sair do portal"
              onClick={() => void logout()}
            >
              <LogOut size={18} />
            </button>
            <a
              href="#account"
              className="avatar small"
              aria-label="Minha conta"
            >
              {initials(account.name)}
            </a>
          </div>
        </header>
        <main className="page-content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">
                {admin ? "PORTAL DE ADMINISTRAÇÃO" : "PORTAL DO CLIENTE"}
              </span>
              <h1>{pageNames[page]}</h1>
              <p>{descriptions[page]}</p>
            </div>
            <div className="page-actions">
              <button
                className="button secondary refresh-button"
                aria-label="Atualizar"
                onClick={() => void refresh()}
                disabled={refreshing}
              >
                <RefreshCw size={16} className={refreshing ? "spin" : ""} />
                <span>Atualizar</span>
              </button>
              {page === "clients" && admin && (
                <button
                  className="button primary"
                  onClick={() => {
                    setEditingClient(undefined);
                    setShowClient(true);
                  }}
                >
                  <Plus size={17} />
                  Novo cliente
                </button>
              )}
              {page === "servers" && admin && data?.bot.inviteUrl && (
                <a
                  className="button primary"
                  href={data.bot.inviteUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Plus size={17} />
                  Adicionar servidor
                </a>
              )}
            </div>
          </div>
          {admin && page !== "updates" && (
            <UpdateNotice status={updates.status} />
          )}
          {admin && page === "updates" && <Updates state={updates} />}
          {error && page !== "updates" && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          {!data && !error && page !== "updates" && (
            <div className="content-loading">
              <span className="spinner" />
              Carregando seu workspace…
            </div>
          )}
          {data && (
            <>
              {page === "overview" && (
                <>
                  <section className="welcome-card">
                    <div className="welcome-copy">
                      <span className="welcome-greeting">
                        Olá, {account.name.split(" ")[0]}.
                      </span>
                      <h2>
                        {data.guilds.length ? (
                          <>
                            Suas comunidades,
                            <br />
                            <span>mais conectadas.</span>
                          </>
                        ) : (
                          <>
                            Seu próximo servidor
                            <br />
                            <span>começa aqui.</span>
                          </>
                        )}
                      </h2>
                      <p>
                        {data.guilds.length
                          ? "Cuide dos detalhes. O Nimbo cuida da experiência."
                          : "Leve o Nimbo para o Discord e personalize a experiência da sua comunidade."}
                      </p>
                      {data.guilds.length ? (
                        <a href="#servers" className="button light">
                          <Server size={17} />
                          Gerenciar servidores
                        </a>
                      ) : admin && data.bot.inviteUrl ? (
                        <a
                          href={data.bot.inviteUrl}
                          className="button light"
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Plus size={17} />
                          Adicionar ao Discord
                        </a>
                      ) : (
                        <a href="#servers" className="button light">
                          <Server size={17} />
                          Meus servidores
                        </a>
                      )}
                    </div>
                    <div className="welcome-art">
                      <img src="/assets/nimbo-avatar.png" alt="Mascote Nimbo" />
                    </div>
                  </section>
                  <div className="stats-grid">
                    <Stat
                      icon={Server}
                      label="Servidores"
                      value={count(data.guilds.length)}
                    />
                    <Stat
                      icon={Users}
                      label={
                        admin ? "Clientes ativos" : "Membros nas comunidades"
                      }
                      value={count(
                        admin
                          ? data.clients.filter((client) => client.active)
                              .length
                          : data.guilds.reduce(
                              (sum, item) => sum + (item.members ?? 0),
                              0,
                            ),
                      )}
                      color="purple"
                    />
                    <Stat
                      icon={Radio}
                      label="Servidores Premium"
                      value={count(
                        data.guilds.filter((item) => item.entitlement.premium)
                          .length,
                      )}
                      color="teal"
                    />
                    <Stat
                      icon={Activity}
                      label="Latência do bot"
                      value={
                        data.bot.latency === null
                          ? "—"
                          : `${Math.round(data.bot.latency)} ms`
                      }
                      color="orange"
                    />
                  </div>
                  <div className="overview-grid">
                    <section className="panel">
                      <div className="section-heading">
                        <h2>Seus servidores</h2>
                        <a href="#servers" className="text-link">
                          Ver todos
                        </a>
                      </div>
                      {data.guilds.length ? (
                        <div className="compact-guilds">
                          {data.guilds.slice(0, 3).map((item) => (
                            <button
                              key={item.id}
                              onClick={() => configure(item)}
                            >
                              <GuildAvatar guild={item} />
                              <span>
                                <strong>{item.name}</strong>
                                <small>
                                  {item.members === null
                                    ? "Conexão pendente"
                                    : `${count(item.members)} membros`}
                                </small>
                              </span>
                              <span className="command-tag">
                                {modeNames[item.settings.mode]}
                              </span>
                              <Settings2 size={17} />
                            </button>
                          ))}
                        </div>
                      ) : (
                        <EmptyGuilds
                          invite={data.bot.inviteUrl}
                          admin={admin}
                        />
                      )}
                    </section>
                    <section className="panel">
                      <div className="section-heading">
                        <h2>Atividade recente</h2>
                        <a href="#activity" className="text-link">
                          Ver tudo
                        </a>
                      </div>
                      <EventList events={data.events.slice(0, 5)} />
                    </section>
                  </div>
                  <section className="connection-card">
                    <div className="connection-icon">
                      <Command size={24} />
                    </div>
                    <div>
                      <h3>Um comando. Todas as possibilidades.</h3>
                      <p>Escolha como chamar o Nimbo em cada servidor.</p>
                    </div>
                    <code>/ajuda</code>
                    <a className="button secondary" href="#commands">
                      Configurar comando
                    </a>
                  </section>
                </>
              )}
              {page === "servers" && (
                <>
                  <DiscordConnection data={data} />
                  <aside className="info-note">
                    <Users size={18} />
                    <p>
                      Os clientes entram em{" "}
                      <a
                        className="text-link"
                        href="/clientes"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Área do cliente
                      </a>{" "}
                      com a conta cadastrada aqui e visualizam apenas os
                      servidores vinculados.
                    </p>
                  </aside>
                  <div className="list-toolbar">
                    <div className="search-field">
                      <Search size={18} />
                      <input
                        aria-label="Buscar servidor"
                        placeholder="Buscar por nome ou ID…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                    <span className="muted">
                      {count(filteredGuilds.length)} servidor
                      {filteredGuilds.length === 1 ? "" : "es"}
                    </span>
                  </div>
                  {data.guilds.length ? (
                    <div className="guild-grid">
                      {filteredGuilds.map((item) => (
                        <article className="panel guild-card" key={item.id}>
                          <span
                            className={`status-tag ${item.entitlement.premium ? "premium-tag" : "neutral"}`}
                          >
                            {item.entitlement.planName}
                          </span>
                          <div className="guild-card-top">
                            <GuildAvatar guild={item} />
                            <span
                              className={`status-tag ${item.installed ? "green" : "neutral"}`}
                            >
                              <i />
                              {item.installed ? "Conectado" : "Pendente"}
                            </span>
                          </div>
                          <h2>{item.name}</h2>
                          <p>
                            {item.members === null
                              ? "Aguardando conexão com o Discord"
                              : `${count(item.members)} membros`}
                          </p>
                          <div className="guild-card-details">
                            <span>Comando</span>
                            <code>
                              {item.settings.mode === "PREFIX"
                                ? `${item.settings.prefix}ajuda`
                                : "/ajuda"}
                            </code>
                          </div>
                          {admin && (
                            <div className="guild-card-details">
                              <span>Clientes vinculados</span>
                              <strong>{item.clients.length}</strong>
                            </div>
                          )}
                          <button
                            className="button secondary"
                            onClick={() => configure(item)}
                          >
                            <Settings2 size={16} />
                            Configurar servidor
                          </button>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <section className="panel">
                      <EmptyGuilds invite={data.bot.inviteUrl} admin={admin} />
                    </section>
                  )}
                  {data.guilds.length > 0 && !filteredGuilds.length && (
                    <div className="empty-state">
                      <Search size={26} />
                      <h3>Nenhum servidor encontrado.</h3>
                      <p>Tente buscar por outro nome ou ID.</p>
                    </div>
                  )}
                </>
              )}
              {page === "commands" &&
                (guild ? (
                  <>
                    <div className="server-selector">
                      <GuildAvatar guild={guild} />
                      <label>
                        <span>Configurando servidor</span>
                        <select
                          aria-label="Servidor para configurar"
                          value={guild.id}
                          onChange={(event) =>
                            setSelectedGuild(event.target.value)
                          }
                        >
                          {data.guilds.map((item) => (
                            <option value={item.id} key={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <span
                        className={`status-tag ${guild.installed ? "green" : "neutral"}`}
                      >
                        {guild.installed ? "Conectado" : "Conexão pendente"}
                      </span>
                    </div>
                    <SettingsForm
                      key={guild.id}
                      guild={guild}
                      prefixEnabled={
                        data.bot.prefixCommandsEnabled &&
                        guild.entitlement.features.includes("CUSTOM_PREFIX")
                      }
                      onSaved={() => saved("Configurações salvas no servidor.")}
                    />
                    <aside className="info-note">
                      <CircleHelp size={18} />
                      <p>
                        As alterações ficam disponíveis para o bot assim que
                        forem salvas. Cada servidor tem sua própria
                        configuração.
                      </p>
                    </aside>
                  </>
                ) : (
                  <section className="panel">
                    <EmptyGuilds invite={data.bot.inviteUrl} admin={admin} />
                  </section>
                ))}
              {page === "clients" && admin && (
                <>
                  <div className="list-toolbar">
                    <div className="search-field">
                      <Search size={18} />
                      <input
                        aria-label="Buscar cliente"
                        placeholder="Buscar por nome ou email…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                    <select
                      aria-label="Filtrar clientes por estado"
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                    >
                      <option value="all">Todos os clientes</option>
                      <option value="active">Contas ativas</option>
                      <option value="inactive">Contas inativas</option>
                    </select>
                  </div>
                  <section className="panel table-panel">
                    {data.clients.length ? (
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th>Cliente</th>
                              <th>Servidores</th>
                              <th>Estado</th>
                              <th>Cliente desde</th>
                              <th>
                                <span className="sr-only">Ações</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredClients.map((client) => (
                              <tr key={client.id}>
                                <td>
                                  <div className="client-cell">
                                    <span className="avatar">
                                      {initials(client.name)}
                                    </span>
                                    <div>
                                      <strong>{client.name}</strong>
                                      <span>{client.email}</span>
                                    </div>
                                  </div>
                                </td>
                                <td>
                                  <span className="server-count">
                                    <Server size={15} />
                                    {client.guildIds.length}
                                  </span>
                                </td>
                                <td>
                                  <span
                                    className={`status-tag ${client.active ? "green" : "neutral"}`}
                                  >
                                    <i />
                                    {client.active ? "Ativo" : "Inativo"}
                                  </span>
                                </td>
                                <td className="muted">
                                  {date(client.createdAt)}
                                </td>
                                <td>
                                  <button
                                    className="button small secondary"
                                    onClick={() => {
                                      setEditingClient(client);
                                      setShowClient(true);
                                    }}
                                  >
                                    Editar
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {!filteredClients.length && (
                          <div className="empty-inline">
                            <p>Nenhum cliente encontrado para esta busca.</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="empty-state">
                        <div className="empty-icon">
                          <Users size={29} />
                        </div>
                        <h3>Seu primeiro cliente começa aqui.</h3>
                        <p>
                          Cadastre uma conta e escolha os servidores que ela
                          pode configurar.
                        </p>
                        <button
                          className="button primary"
                          onClick={() => {
                            setEditingClient(undefined);
                            setShowClient(true);
                          }}
                        >
                          <Plus size={17} />
                          Cadastrar cliente
                        </button>
                      </div>
                    )}
                  </section>
                </>
              )}
              {page === "clients" && !admin && (
                <section className="panel empty-state">
                  <ShieldCheck size={30} />
                  <h2>Área administrativa</h2>
                  <p>Use o menu Servidores para acessar suas comunidades.</p>
                  <a className="button primary" href="#servers">
                    Meus servidores
                  </a>
                </section>
              )}
              {page === "team" && admin && <AdminAccess />}
              {page === "billing" && (
                <Billing overview={data} onChanged={refresh} />
              )}
              {page === "activity" && (
                <section className="panel activity-panel">
                  <div className="section-heading">
                    <div>
                      <h2>Histórico do portal</h2>
                      <p>
                        Os 50 registros mais recentes disponíveis para sua
                        conta.
                      </p>
                    </div>
                    <Activity size={21} />
                  </div>
                  <EventList events={data.events} full />
                </section>
              )}
              {page === "account" && (
                <>
                  <DiscordConnection data={data} account />
                  <AccountForm
                    user={account}
                    hasPassword={data.hasPassword}
                    discordLinked={data.discordLinked}
                    billingEmail={data.billingEmail}
                    onSaved={() => saved("Dados da conta atualizados.")}
                  />
                </>
              )}
            </>
          )}
          <footer className="page-footer">
            <span>© {new Date().getFullYear()} Nimbo</span>
            <span>Feito para conectar comunidades.</span>
          </footer>
        </main>
      </div>
      {showClient && data && (
        <ClientDialog
          client={editingClient}
          guilds={data.guilds}
          onClose={() => setShowClient(false)}
          onSaved={() =>
            saved(editingClient ? "Cliente atualizado." : "Cliente cadastrado.")
          }
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <span>
            <Check size={17} />
          </span>
          {toast}
          <button aria-label="Fechar aviso" onClick={() => setToast("")}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
