import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  X,
  Trash2,
} from "lucide-react";
import { api, errorMessage } from "./api";

type AccessData = {
  currentUserId: string;
  requests: {
    id: string;
    name: string;
    email: string;
    status: string;
    createdAt: string;
    invite: { expiresAt: string } | null;
  }[];
  admins: {
    id: string;
    name: string;
    email: string | null;
    active: boolean;
    createdAt: string;
  }[];
  mailReady: boolean;
};
const statusNames: Record<string, string> = {
  PENDING: "Aguardando aprovação",
  APPROVED: "Convite aprovado",
  REGISTERED: "Cadastro concluído",
  DECLINED: "Recusado",
};
export function AdminAccess() {
  const [data, setData] = useState<AccessData>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(""),
    [invite, setInvite] = useState<{
      url: string;
      emailSent: boolean;
      expiresAt: string;
    }>();
  const [removing, setRemoving] = useState<AccessData["admins"][number]>();
  async function remove() {
    if (!removing) return;
    setBusy(removing.id);
    try {
      await api(`/admin-access/accounts/${removing.id}`, "DELETE", {
        confirm: true,
      });
      await load();
      setRemoving(undefined);
      setNotice(
        `O acesso de ${removing.name} foi removido. O histórico foi preservado.`,
      );
    } finally {
      setBusy("");
    }
  }
  async function load() {
    setData(await api<AccessData>("/admin-access"));
  }
  useEffect(() => {
    void load().catch((failure) => setError(errorMessage(failure)));
  }, []);
  async function act(id: string, action: "approve" | "reject") {
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const result = await api<{
        url: string;
        emailSent: boolean;
        expiresAt: string;
      }>(`/admin-access/${id}/${action}`, "POST");
      setInvite(action === "approve" ? result : undefined);
      await load();
      setNotice(
        action === "approve"
          ? "Convite gerado. Compartilhe o link somente com a pessoa aprovada."
          : "Solicitação recusada. Convites anteriores foram revogados.",
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="access-page">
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
          <p>Carregando acessos administrativos…</p>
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
          <aside className="info-note">
            <ShieldCheck size={20} />
            <p>
              O cadastro público cria uma solicitação. Somente após sua
              aprovação a pessoa recebe um convite para definir a senha e
              acessar a administração.{" "}
              {data.mailReady
                ? "O convite também será enviado por email."
                : "O envio de email ainda não está configurado. Você pode copiar o convite e compartilhá-lo diretamente."}
            </p>
          </aside>
          {invite && (
            <section className="panel invite-result">
              <div className="section-heading">
                <h2>Convite administrativo</h2>
                <button
                  className="icon-button"
                  aria-label="Ocultar convite"
                  onClick={() => setInvite(undefined)}
                >
                  <X size={18} />
                </button>
              </div>
              <p>
                {invite.emailSent
                  ? "Convite enviado por email."
                  : "Envie este link à pessoa aprovada."}{" "}
                Válido até {new Date(invite.expiresAt).toLocaleString("pt-BR")}.
              </p>
              <label>
                Link privado do convite
                <input
                  readOnly
                  value={invite.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <button
                className="button secondary"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(invite.url)
                    .then(() => setNotice("Convite copiado."))
                    .catch(() =>
                      setNotice("Selecione o link e copie-o manualmente."),
                    )
                }
              >
                <Copy size={16} />
                Copiar convite
              </button>
            </section>
          )}
          <section className="panel table-panel">
            <div className="section-heading access-heading">
              <div>
                <h2>Solicitações de cadastro</h2>
                <p>Até 100 solicitações recentes.</p>
              </div>
              <button
                className="button secondary"
                onClick={() =>
                  void load().catch((failure) =>
                    setError(errorMessage(failure)),
                  )
                }
              >
                <RefreshCw size={16} />
                Atualizar solicitações
              </button>
            </div>
            {data.requests.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Pessoa</th>
                      <th>Situação</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.requests.map((request) => (
                      <tr key={request.id}>
                        <td>
                          <strong>{request.name}</strong>
                          <small className="billing-cell-note">
                            {request.email}
                          </small>
                        </td>
                        <td>
                          <span
                            className={`status-tag ${request.status === "REGISTERED" ? "green" : "neutral"}`}
                          >
                            {statusNames[request.status] ?? request.status}
                          </span>
                        </td>
                        <td>
                          {request.status !== "REGISTERED" && (
                            <div className="billing-row-actions">
                              <button
                                className="button small primary"
                                disabled={Boolean(busy)}
                                onClick={() => void act(request.id, "approve")}
                              >
                                {busy === request.id && (
                                  <LoaderCircle className="spin" size={15} />
                                )}
                                {request.status === "APPROVED"
                                  ? "Gerar novo convite"
                                  : "Aprovar cadastro"}
                              </button>
                              {request.status !== "DECLINED" && (
                                <button
                                  className="button small secondary"
                                  disabled={Boolean(busy)}
                                  onClick={() => void act(request.id, "reject")}
                                >
                                  Recusar
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-inline">
                <p>
                  As solicitações enviadas pelo formulário Cadastre-se
                  aparecerão aqui.
                </p>
              </div>
            )}
          </section>
          <section className="panel table-panel">
            <div className="section-heading access-heading">
              <h2>Contas administrativas</h2>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Email</th>
                    <th>Acesso</th>
                    <th>Cadastro</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {data.admins.map((admin) => (
                    <tr key={admin.id}>
                      <td>
                        <strong>{admin.name}</strong>
                        {admin.id === data.currentUserId && (
                          <small className="billing-cell-note">Sua conta</small>
                        )}
                      </td>
                      <td>{admin.email}</td>
                      <td>
                        <span
                          className={`status-tag ${admin.active ? "green" : "neutral"}`}
                        >
                          {admin.active ? "Ativo" : "Suspenso"}
                        </span>
                      </td>
                      <td>
                        {new Date(admin.createdAt).toLocaleDateString("pt-BR")}
                      </td>
                      <td>
                        <button
                          className="button small danger-secondary"
                          disabled={
                            Boolean(busy) ||
                            admin.id === data.currentUserId ||
                            (admin.active &&
                              data.admins.filter((item) => item.active)
                                .length <= 1)
                          }
                          aria-label={`Remover administrador ${admin.name}`}
                          title={
                            admin.id === data.currentUserId
                              ? "Sua própria conta está protegida"
                              : "Remover o acesso desta conta"
                          }
                          onClick={() => setRemoving(admin)}
                        >
                          <Trash2 size={15} />
                          Remover
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <p className="management-footnote">
            A remoção encerra as sessões e revoga as credenciais de acesso. A
            própria conta e o último administrador ativo são protegidos. O
            histórico de operações permanece disponível.
          </p>
        </>
      )}
      {removing && (
        <RemoveAdminDialog
          admin={removing}
          busy={Boolean(busy)}
          onClose={() => setRemoving(undefined)}
          onConfirm={remove}
        />
      )}
    </div>
  );
}

function RemoveAdminDialog({
  admin,
  busy,
  onClose,
  onConfirm,
}: {
  admin: AccessData["admins"][number];
  busy: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="remove-admin-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id="remove-admin-title">Remover administrador?</h2>
        <button
          className="icon-button"
          aria-label="Cancelar remoção"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <p>
        <strong>{admin.name}</strong> ({admin.email ?? "sem email"}) perderá o
        acesso à administração. As sessões e credenciais serão revogadas e o
        histórico será preservado.
      </p>
      <label className="checkbox-label remove-confirm">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          disabled={busy}
        />
        Confirmo a remoção do acesso desta conta.
      </label>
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
          className="button danger-primary"
          disabled={!confirmed || busy}
          onClick={() => {
            setError("");
            void onConfirm().catch((failure) =>
              setError(errorMessage(failure)),
            );
          }}
        >
          {busy ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <Trash2 size={16} />
          )}
          Remover acesso
        </button>
      </div>
    </dialog>
  );
}
