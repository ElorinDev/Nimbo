import { useEffect, useRef, useState } from "react";
import { Check, Crown, LoaderCircle, ShieldCheck, X } from "lucide-react";
import type { FormEvent } from "react";
import type {
  PortalGuild,
  PremiumRecoveryOverview,
  PremiumRecoveryResult,
} from "../../src/portal/contracts";
import { api, errorMessage } from "./api";

export function PremiumRecovery({
  guild,
  onClose,
  onSaved,
}: {
  guild: PortalGuild;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<PremiumRecoveryOverview>();
  const [subscriptionId, setSubscriptionId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PremiumRecoveryResult>();

  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    void api<PremiumRecoveryOverview>(`/guilds/${guild.id}/premium-recovery`)
      .then((value) => {
        if (!active) return;
        setData(value);
        if (value.subscriptions.length === 1)
          setSubscriptionId(value.subscriptions[0]!.id);
      })
      .catch((failure) => {
        if (active) setError(errorMessage(failure));
      });
    return () => {
      active = false;
    };
  }, [guild.id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const recovered = await api<PremiumRecoveryResult>(
        `/guilds/${guild.id}/premium-recovery`,
        "POST",
        { subscriptionId, reason },
      );
      setResult(recovered);
      await onSaved();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal premium-recovery"
      aria-labelledby="premium-recovery-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-heading">
        <div>
          <span className="eyebrow">ASSINATURA DO SERVIDOR</span>
          <h2 id="premium-recovery-title">Recuperar Premium</h2>
        </div>
        <button
          className="icon-button"
          aria-label="Fechar recuperação"
          disabled={busy}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <div className="premium-recovery-summary">
        <Crown size={24} />
        <div>
          <strong>{guild.name}</strong>
          <code>{guild.id}</code>
        </div>
      </div>
      {result ? (
        <div className="premium-recovery-result" role="status">
          <Check size={25} />
          <h3>Premium confirmado</h3>
          <p>
            {result.entitlement.planName} disponível até{" "}
            {new Date(result.entitlement.paidUntil!).toLocaleDateString(
              "pt-BR",
            )}
            .
          </p>
          <p>
            Pagamento conferido no Mercado Pago. A recuperação foi registrada no
            histórico deste servidor.
          </p>
        </div>
      ) : data ? (
        data.subscriptions.length ? (
          <form onSubmit={(event) => void submit(event)}>
            <p className="management-footnote">
              Selecione a assinatura paga. O Nimbo confere o pagamento no
              Mercado Pago e aplica automaticamente o período contratado.
            </p>
            {!data.ready && (
              <p className="notice">
                A integração de pagamentos precisa estar configurada para
                conferir e recuperar o Premium.
              </p>
            )}
            <label>
              Assinatura do servidor
              <select
                required
                disabled={busy}
                value={subscriptionId}
                onChange={(event) => setSubscriptionId(event.target.value)}
              >
                <option value="">Escolha a assinatura</option>
                {data.subscriptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.planName} · {row.payer} ·{" "}
                    {new Date(row.createdAt).toLocaleDateString("pt-BR")} ·{" "}
                    {row.id}
                  </option>
                ))}
              </select>
              <small>Até 50 assinaturas mais recentes deste servidor.</small>
            </label>
            <label>
              Motivo para o histórico
              <textarea
                required
                minLength={10}
                maxLength={500}
                rows={3}
                disabled={busy}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Ex.: pagamento aprovado, mas o servidor continua Free."
              />
              <small>
                De 10 a 500 caracteres. O motivo aparece no histórico do
                servidor.
              </small>
            </label>
            <aside className="info-note">
              <ShieldCheck size={19} />
              <p>
                A vigência segue o período pago. Pagamentos pendentes,
                reembolsados ou contestados não liberam o Premium.
              </p>
            </aside>
            <div className="modal-footer">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={onClose}
              >
                Cancelar
              </button>
              <button
                className="button primary"
                disabled={
                  busy ||
                  !data.ready ||
                  !subscriptionId ||
                  reason.trim().length < 10
                }
              >
                {busy ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <ShieldCheck size={17} />
                )}
                {busy
                  ? "Conferindo pagamento…"
                  : "Verificar pagamento e ativar"}
              </button>
            </div>
          </form>
        ) : (
          <div className="empty-inline">
            <p>
              Nenhuma assinatura Premium registrada para este servidor. Confira
              se a compra foi feita para o servidor correto.
            </p>
          </div>
        )
      ) : (
        !error && (
          <div className="content-loading">
            <LoaderCircle size={23} className="spin" />
            <span>Consultando assinaturas…</span>
          </div>
        )
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {(result || !data?.subscriptions.length) && (
        <div className="modal-footer">
          <button
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Fechar
          </button>
        </div>
      )}
    </dialog>
  );
}
