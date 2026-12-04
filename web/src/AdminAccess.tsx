import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Check,
  Copy,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  X,
  Users,
  UserCheck,
  UserX,
  Inbox,
  Mail,
  Pause,
  Play,
  Trash2,
  UserPlus,
} from "lucide-react";
import type {
  IssuedTeamInvite,
  TeamMemberDetail,
  TeamOverview,
} from "../../src/portal/team-contracts";
import { api, errorMessage } from "./api";
import { RecentActivity } from "./Activity";
import { teamChanged } from "./team";
import type { AdminAccess as Access } from "../../src/admin-permissions";
import { Roles } from "./Roles";
import {
  Members,
  Requests,
  Invites,
  teamDate,
  teamInitials,
} from "./TeamRecords";

type Tab = "members" | "requests" | "invites" | "roles";
export type TeamAction = {
  adminRoleId?: string | null;
  kind:
    | "approve"
    | "reject"
    | "renew"
    | "revoke"
    | "suspend"
    | "reactivate"
    | "remove";
  id: string;
  name: string;
  email: string | null;
};
export function AdminAccess({ access }: { access: Access }) {
  const administrator = access.fullAccess;
  const [data, setData] = useState<TeamOverview>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("members"),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<string>(),
    [confirm, setConfirm] = useState<TeamAction>(),
    [freshInvite, setFreshInvite] = useState<IssuedTeamInvite>();
  const [showInvite, setShowInvite] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<TeamOverview>("/admin-access"));
      setError("");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load().catch((failure) => setError(errorMessage(failure)));
  }, [load]);
  async function refresh() {
    setRevision((value) => value + 1);
    teamChanged();
    await load();
  }
  async function invitePerson(identity: {
    name: string;
    email: string;
    adminRoleId: string;
  }) {
    const issued = await api<IssuedTeamInvite>(
      "/admin-access/invites",
      "POST",
      { ...identity, confirm: true },
    );
    setFreshInvite(issued);
    setShowInvite(false);
    setTab("invites");
    setNotice(
      `Convite gerado para ${issued.name}. Copie o link e envie para ${issued.email}.`,
    );
    await refresh().catch(() =>
      setError(
        "Convite gerado. Atualize a equipe para recarregar os demais dados.",
      ),
    );
  }
  async function execute(action: TeamAction) {
    setError("");
    setNotice("");
    if (action.kind === "approve" || action.kind === "renew") {
      setFreshInvite(
        await api<IssuedTeamInvite>(
          `/admin-access/${action.id}/approve`,
          "POST",
          { adminRoleId: action.adminRoleId ?? "suporte" },
        ),
      );
      setNotice(
        "Convite emitido. Compartilhe o link apenas com o destinatário indicado.",
      );
      setTab("invites");
    } else if (action.kind === "reject" || action.kind === "revoke") {
      await api(`/admin-access/${action.id}/${action.kind}`, "POST", {
        confirm: true,
      });
      if (freshInvite?.requestId === action.id) setFreshInvite(undefined);
      setNotice(
        action.kind === "reject"
          ? "Solicitação recusada."
          : "Convite revogado. O link anterior não permite mais o cadastro.",
      );
    } else {
      await api(
        `/admin-access/accounts/${action.id}`,
        action.kind === "remove" ? "DELETE" : "PATCH",
        {
          confirm: true,
          ...(action.kind === "remove"
            ? {}
            : { active: action.kind === "reactivate" }),
        },
      );
      setNotice(
        action.kind === "remove"
          ? "Acesso removido. O histórico foi preservado."
          : action.kind === "suspend"
            ? "Conta suspensa e sessões encerradas."
            : "Conta reativada. A pessoa poderá entrar novamente.",
      );
    }
    setConfirm(undefined);
    await refresh().catch(() =>
      setError(
        "Alteração concluída. Atualize a página para recarregar os dados da equipe.",
      ),
    );
  }
  function copyInvite() {
    if (!navigator.clipboard?.writeText) {
      setNotice("Selecione o campo Link do convite e copie-o manualmente.");
      return;
    }
    if (freshInvite)
      void navigator.clipboard
        .writeText(freshInvite.url)
        .then(() => setNotice("Convite copiado."))
        .catch(() =>
          setNotice("Selecione o campo Link do convite e copie-o manualmente."),
        );
  }
  const tabs = [
    {
      id: "members" as const,
      label: "Membros",
      count: data?.admins.length ?? 0,
      icon: Users,
    },
    {
      id: "requests" as const,
      label: "Solicitações",
      count: data?.summary.pending ?? 0,
      icon: Inbox,
    },
    {
      id: "invites" as const,
      label: "Convites",
      count: data?.summary.openInvites ?? 0,
      icon: Mail,
    },
    ...(administrator
      ? [
          {
            id: "roles" as const,
            label: "Cargos",
            count: data?.assignableRoles.length ?? 0,
            icon: ShieldCheck,
          },
        ]
      : []),
  ];
  return (
    <div className="team-page">
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="billing-success" role="status">
          <Check size={18} />
          {notice}
        </div>
      )}
      {!data ? (
        <section className="panel empty-state">
          <LoaderCircle className="spin" />
          <p>Carregando a equipe administrativa…</p>
          <button
            className="button secondary"
            onClick={() =>
              void load().catch((failure) => setError(errorMessage(failure)))
            }
          >
            Tentar novamente
          </button>
        </section>
      ) : (
        <>
          <section className="team-intro panel">
            <span className="management-symbol">
              <ShieldCheck size={26} />
            </span>
            <div>
              <span className="eyebrow">GESTÃO DE ACESSOS</span>
              <h2>As pessoas que cuidam do Nimbo.</h2>
              <p>
                Organize a equipe, acompanhe solicitações e controle os convites
                administrativos.
              </p>
            </div>
            <div className="team-intro-actions">
              {administrator && (
                <button
                  className="button primary"
                  onClick={() => setShowInvite(true)}
                >
                  <UserPlus size={17} />
                  Convidar membro
                </button>
              )}
              <button
                className="button secondary"
                disabled={loading}
                onClick={() =>
                  void refresh().catch((failure) =>
                    setError(errorMessage(failure)),
                  )
                }
              >
                <RefreshCw size={16} className={loading ? "spin" : ""} />
                Atualizar equipe
              </button>
            </div>
          </section>
          <div className="team-metrics">
            {[
              {
                label: "Membros ativos",
                value: data.summary.active,
                icon: UserCheck,
                color: "green",
              },
              {
                label: "Contas suspensas",
                value: data.summary.suspended,
                icon: UserX,
                color: "muted",
              },
              {
                label: "Solicitações pendentes",
                value: data.summary.pending,
                icon: Inbox,
                color: "amber",
              },
              {
                label: "Convites válidos",
                value: data.summary.openInvites,
                icon: Mail,
                color: "blue",
              },
            ].map((item) => (
              <article className="panel" key={item.label}>
                <span className={`team-metric-icon ${item.color}`}>
                  <item.icon size={20} />
                </span>
                <span>{item.label}</span>
                <strong>{item.value.toLocaleString("pt-BR")}</strong>
              </article>
            ))}
          </div>
          {freshInvite && (
            <section className="panel team-invite-result">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">LINK PRIVADO</span>
                  <h2>Convite para {freshInvite.name}</h2>
                </div>
                <button
                  className="icon-button"
                  aria-label="Ocultar convite"
                  onClick={() => setFreshInvite(undefined)}
                >
                  <X size={18} />
                </button>
              </div>
              <p>
                {freshInvite.email} · Cargo: {freshInvite.adminRoleName} ·
                Válido até {teamDate(freshInvite.expiresAt)}.
              </p>
              <p>
                {freshInvite.emailSent
                  ? "O convite também foi enviado por email."
                  : "Copie o convite e envie diretamente ao destinatário."}
              </p>
              <div className="team-copy">
                <label>
                  Link do convite
                  <input
                    readOnly
                    value={freshInvite.url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </label>
                <button className="button primary" onClick={copyInvite}>
                  <Copy size={16} />
                  Copiar link
                </button>
              </div>
              <small>
                O link fica disponível nesta tela durante a sessão atual da
                página. Para obter outro depois, renove o convite; o link
                anterior será invalidado.
              </small>
            </section>
          )}
          <div
            className="team-tabs"
            role="tablist"
            aria-label="Gestão da equipe"
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const index = tabs.findIndex((item) => item.id === tab);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                      tabs.length;
              const nextTab = tabs[next]!.id;
              setTab(nextTab);
              document.getElementById(`team-tab-${nextTab}`)?.focus();
            }}
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                id={`team-tab-${item.id}`}
                role="tab"
                aria-selected={tab === item.id}
                aria-controls={`team-panel-${item.id}`}
                tabIndex={tab === item.id ? 0 : -1}
                onClick={() => setTab(item.id)}
              >
                <item.icon size={18} />
                {item.label}
                <span>{item.count}</span>
              </button>
            ))}
          </div>
          <section
            id={`team-panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`team-tab-${tab}`}
            tabIndex={0}
          >
            {tab === "members" && <Members data={data} onDetail={setDetail} />}
            {tab === "requests" && (
              <Requests
                revision={revision}
                onAction={setConfirm}
                manage={administrator}
              />
            )}
            {tab === "invites" && (
              <Invites
                manage={administrator}
                revision={revision}
                onAction={setConfirm}
                freshInvite={freshInvite}
                onCopy={copyInvite}
              />
            )}
            {tab === "roles" && administrator && <Roles onChanged={refresh} />}
          </section>
          <aside className="info-note team-footnote">
            <ShieldCheck size={19} />
            <p>
              O cargo define as áreas e ações disponíveis. A própria conta e o
              último Administrador ativo são protegidos. Suspensões, reativações
              e remoções ficam registradas em Atividades.
            </p>
          </aside>
          {!data.mailReady && (
            <p className="management-footnote">
              O envio de email ainda não está configurado. Os convites podem ser
              copiados e compartilhados diretamente.
            </p>
          )}
        </>
      )}
      {detail && data && (
        <MemberDialog
          key={detail}
          id={detail}
          currentUserId={data.currentUserId}
          activeCount={data.administratorCount}
          administrator={administrator}
          roles={data.assignableRoles}
          onRoleChanged={async () => {
            setDetail(undefined);
            setNotice(
              "Cargo atualizado. As sessões do membro foram encerradas.",
            );
            await refresh();
          }}
          onClose={() => setDetail(undefined)}
          onAction={(action) => {
            setDetail(undefined);
            setConfirm(action);
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          key={`${confirm.kind}-${confirm.id}`}
          action={confirm}
          roles={data?.assignableRoles ?? []}
          onClose={() => setConfirm(undefined)}
          onConfirm={(adminRoleId) =>
            execute({ ...confirm, ...(adminRoleId ? { adminRoleId } : {}) })
          }
        />
      )}
      {showInvite && (
        <InviteAdminDialog
          roles={data?.assignableRoles ?? []}
          onClose={() => setShowInvite(false)}
          onGenerate={invitePerson}
        />
      )}
    </div>
  );
}

function InviteAdminDialog({
  onClose,
  onGenerate,
  roles,
}: {
  roles: TeamOverview["assignableRoles"];
  onClose: () => void;
  onGenerate: (identity: {
    name: string;
    email: string;
    adminRoleId: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState(""),
    [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [adminRoleId, setAdminRoleId] = useState(
    roles.some((role) => role.id === "suporte") ? "suporte" : "",
  );
  return (
    <Modal
      title="Convidar membro"
      titleId="team-invite-title"
      onClose={onClose}
      busy={busy}
    >
      <p className="team-invite-description">
        Informe quem você deseja convidar. Você poderá copiar o link e enviá-lo
        diretamente à pessoa.
      </p>
      <form
        className="team-invite-form"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          void onGenerate({ name, email, adminRoleId })
            .catch((failure) => setError(errorMessage(failure)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Nome da pessoa
          <input
            name="name"
            autoComplete="name"
            autoFocus
            required
            maxLength={80}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            placeholder="Nome do novo membro"
          />
        </label>
        <label>
          Email do destinatário
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={191}
            value={email}
            disabled={busy}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="pessoa@exemplo.com"
          />
        </label>
        <label>
          Cargo do convidado
          <select
            required
            value={adminRoleId}
            onChange={(event) => setAdminRoleId(event.target.value)}
            disabled={busy}
          >
            <option value="" disabled>
              Selecione um cargo
            </option>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </label>
        <aside className="info-note team-invite-scope">
          <ShieldCheck size={19} />
          <p>
            O convite vale por 48 horas e permite um único cadastro com este
            email. Após definir a senha, a pessoa receberá as permissões do
            cargo escolhido.
          </p>
        </aside>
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
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Mail size={16} />
            )}
            Gerar convite
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Modal({
  title,
  titleId,
  children,
  onClose,
  busy = false,
  wide = false,
}: {
  title: string;
  titleId: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "team-member-modal" : ""}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Fechar janela"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function MemberDialog({
  id,
  currentUserId,
  activeCount,
  onClose,
  onAction,
  administrator,
  roles,
  onRoleChanged,
}: {
  administrator: boolean;
  roles: TeamOverview["assignableRoles"];
  onRoleChanged: () => Promise<void>;
  id: string;
  currentUserId: string;
  activeCount: number;
  onClose: () => void;
  onAction: (action: TeamAction) => void;
}) {
  const [data, setData] = useState<TeamMemberDetail>(),
    [error, setError] = useState("");
  const [selectedRole, setSelectedRole] = useState(""),
    [savingRole, setSavingRole] = useState(false);
  useEffect(() => {
    let active = true;
    void api<TeamMemberDetail>(`/admin-access/accounts/${id}`)
      .then((value) => {
        if (active) {
          setData(value);
          setSelectedRole(value.adminRoleId ?? "");
        }
      })
      .catch((failure) => {
        if (active) setError(errorMessage(failure));
      });
    return () => {
      active = false;
    };
  }, [id]);
  const protectedAccount =
    !administrator ||
    id === currentUserId ||
    Boolean(data?.active && data.fullAccess && activeCount <= 1);
  function act(kind: TeamAction["kind"]) {
    if (data)
      onAction({ kind, id: data.id, name: data.name, email: data.email });
  }
  return (
    <Modal
      title="Detalhes do membro"
      titleId="team-member-title"
      wide
      onClose={onClose}
    >
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {!data && !error && (
        <p className="team-list-loading">
          <LoaderCircle className="spin" size={20} />
          Carregando membro…
        </p>
      )}
      {data && (
        <>
          <div className="team-member-heading">
            <span className="avatar">{teamInitials(data.name)}</span>
            <div>
              <h3>{data.name}</h3>
              <p>{data.email ?? "Email não informado"}</p>
            </div>
            <span className={`status-tag ${data.active ? "green" : "neutral"}`}>
              {data.active ? "Ativo" : "Suspenso"}
            </span>
          </div>
          <dl className="team-member-data">
            <div>
              <dt>ID da conta</dt>
              <dd>
                <code>{data.id}</code>
              </dd>
            </div>
            <div>
              <dt>Perfil de acesso</dt>
              <dd>{data.adminRoleName}</dd>
            </div>
            <div>
              <dt>Cadastro</dt>
              <dd>{teamDate(data.createdAt)}</dd>
            </div>
            <div>
              <dt>Último acesso</dt>
              <dd>
                {data.lastLoginAt
                  ? teamDate(data.lastLoginAt)
                  : "Sem acesso registrado"}
              </dd>
            </div>
          </dl>
          {administrator && (
            <form
              className="team-role-assignment"
              onSubmit={(event) => {
                event.preventDefault();
                setSavingRole(true);
                setError("");
                void api(`/admin-access/accounts/${id}/role`, "PUT", {
                  adminRoleId: selectedRole,
                  confirm: true,
                })
                  .then(onRoleChanged)
                  .catch((failure) => setError(errorMessage(failure)))
                  .finally(() => setSavingRole(false));
              }}
            >
              <label>
                Cargo do membro
                <select
                  value={selectedRole}
                  required
                  disabled={id === currentUserId || savingRole}
                  onChange={(event) => setSelectedRole(event.target.value)}
                >
                  <option value="" disabled>
                    Selecione um cargo
                  </option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button primary"
                disabled={
                  id === currentUserId ||
                  savingRole ||
                  !selectedRole ||
                  selectedRole === data.adminRoleId
                }
              >
                {savingRole && <LoaderCircle size={16} className="spin" />}
                Salvar cargo
              </button>
              <p className="field-help">
                A alteração encerra as sessões do membro. O último Administrador
                ativo permanece protegido.
              </p>
            </form>
          )}
          <section className="team-detail-section">
            <h3>Permissões do perfil</h3>
            {!data.active && (
              <p className="team-suspended-note">
                O acesso está suspenso. Estas permissões só poderão ser usadas
                após a reativação.
              </p>
            )}
            <ul className="team-permissions">
              {data.permissions.map((permission) => (
                <li key={permission}>
                  <ShieldCheck size={15} />
                  {permission}
                </li>
              ))}
            </ul>
          </section>
          <section className="team-detail-section">
            <h3>Últimas ações desta conta</h3>
            <RecentActivity events={data.events} />
          </section>
          {administrator && (
            <div className="team-member-actions">
              <button
                className="button secondary"
                disabled={protectedAccount}
                title={
                  protectedAccount
                    ? "A própria conta e o último administrador ativo são protegidos"
                    : undefined
                }
                onClick={() => act(data.active ? "suspend" : "reactivate")}
              >
                {data.active ? <Pause size={16} /> : <Play size={16} />}
                {data.active ? "Suspender acesso" : "Reativar acesso"}
              </button>
              <button
                className="button danger-secondary"
                disabled={protectedAccount}
                onClick={() => act("remove")}
              >
                <Trash2 size={16} />
                Remover acesso
              </button>
            </div>
          )}
          {administrator && protectedAccount && (
            <p className="management-footnote">
              A própria conta e o último Administrador ativo não podem ser
              suspensos ou removidos.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
function ConfirmDialog({
  action,
  onClose,
  onConfirm,
  roles,
}: {
  roles: TeamOverview["assignableRoles"];
  action: TeamAction;
  onClose: () => void;
  onConfirm: (adminRoleId?: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  const [adminRoleId, setAdminRoleId] = useState(
    roles.some((role) => role.id === action.adminRoleId)
      ? action.adminRoleId!
      : roles.some((role) => role.id === "suporte")
        ? "suporte"
        : "",
  );
  const choosingRole = action.kind === "approve" || action.kind === "renew";
  const descriptions: Record<
    TeamAction["kind"],
    { title: string; description: string; button: string }
  > = {
    approve: {
      title: "Aprovar acesso administrativo?",
      description:
        "Será emitido um convite válido por 48 horas. Ao concluir o cadastro, esta pessoa receberá as permissões do cargo escolhido.",
      button: "Aprovar e gerar convite",
    },
    reject: {
      title: "Recusar solicitação?",
      description:
        "A solicitação será movida para o histórico. Nenhuma conta será criada e eventuais convites serão revogados.",
      button: "Recusar solicitação",
    },
    renew: {
      title: "Renovar convite?",
      description:
        "O link anterior será invalidado e um novo convite válido por 48 horas será emitido. Compartilhe somente o novo link com o destinatário.",
      button: "Renovar convite",
    },
    revoke: {
      title: "Revogar convite?",
      description:
        "O link deixará de permitir o cadastro. Você poderá emitir um novo convite usando Renovar.",
      button: "Revogar convite",
    },
    suspend: {
      title: "Suspender membro?",
      description:
        "O acesso será bloqueado imediatamente. As sessões e recuperações de senha serão revogadas. A senha e o histórico serão preservados para uma futura reativação.",
      button: "Suspender acesso",
    },
    reactivate: {
      title: "Reativar membro?",
      description:
        "Esta pessoa poderá entrar novamente com as permissões de seu cargo. As sessões anteriores continuarão encerradas.",
      button: "Reativar acesso",
    },
    remove: {
      title: "Remover membro?",
      description:
        "As sessões, a senha e as recuperações serão revogadas. A conta sairá da equipe, preservando seu histórico de operações.",
      button: "Remover acesso",
    },
  };
  const content = descriptions[action.kind];
  return (
    <Modal
      title={content.title}
      titleId="team-confirm-title"
      onClose={onClose}
      busy={busy}
    >
      <div className="team-confirm-person">
        <strong>{action.name}</strong>
        <span>{action.email ?? "Email não informado"}</span>
      </div>
      <p>{content.description}</p>
      {choosingRole && (
        <label>
          Cargo do convite
          <select
            value={adminRoleId}
            required
            onChange={(event) => setAdminRoleId(event.target.value)}
            disabled={busy}
          >
            <option value="" disabled>
              Selecione um cargo
            </option>
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {action.kind === "remove" && (
        <label className="checkbox-label remove-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            disabled={busy}
          />
          Confirmo a remoção do acesso desta conta.
        </label>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="modal-footer">
        <button className="button secondary" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button
          className={`button ${["remove", "suspend", "revoke", "reject"].includes(action.kind) ? "danger-primary" : "primary"}`}
          disabled={
            busy ||
            (choosingRole && !adminRoleId) ||
            (action.kind === "remove" && !confirmed)
          }
          onClick={() => {
            setBusy(true);
            setError("");
            void onConfirm(choosingRole ? adminRoleId : undefined)
              .catch((failure) => setError(errorMessage(failure)))
              .finally(() => setBusy(false));
          }}
        >
          {busy && <LoaderCircle size={16} className="spin" />}
          {content.button}
        </button>
      </div>
    </Modal>
  );
}
