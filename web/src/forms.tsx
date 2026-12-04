import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Check,
  Command,
  LoaderCircle,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  X,
} from "lucide-react";
import { api, errorMessage } from "./api";
import { isValidPrefix, prefixValidationMessage } from "../../src/prefix";
import type {
  Overview,
  PortalGuild,
  PortalUser,
} from "../../src/portal/contracts";

type Client = Overview["clients"][number];

export function SettingsForm({
  guild,
  prefixEnabled,
  onSaved,
}: {
  guild: PortalGuild;
  prefixEnabled: boolean;
  onSaved: () => Promise<void>;
}) {
  const [mode, setMode] = useState(guild.settings.mode);
  const [prefix, setPrefix] = useState(guild.settings.prefix);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!dirty) {
      setMode(guild.settings.mode);
      setPrefix(guild.settings.prefix);
    }
  }, [guild.settings.mode, guild.settings.prefix, dirty]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isValidPrefix(prefix)) {
      setError(prefixValidationMessage);
      return;
    }
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await api(`/guilds/${guild.id}/settings`, "PATCH", { mode, prefix });
      await onSaved();
      setDirty(false);
      setSaved(true);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const modes = [
    {
      value: "SLASH" as const,
      title: "Comando de barra",
      detail: "Use o comando nativo do Discord.",
      example: "/ajuda",
      icon: Command,
    },
    {
      value: "PREFIX" as const,
      title: "Prefixo personalizado",
      detail: "Escolha como chamar o Nimbo.",
      example: `${prefix}ajuda`,
      icon: Terminal,
    },
    {
      value: "BOTH" as const,
      title: "As duas opções",
      detail: "Deixe cada membro escolher.",
      example: `/ajuda ou ${prefix}ajuda`,
      icon: SlidersHorizontal,
    },
  ];
  return (
    <form className="settings-form" onSubmit={(event) => void submit(event)}>
      <section className="panel settings-panel">
        <div className="section-heading">
          <div>
            <h2>Como chamar o Nimbo</h2>
            <p>Um único comando. A forma de acesso fica por sua conta.</p>
          </div>
          <Command size={21} />
        </div>
        <div className="mode-options">
          {modes.map((option) => (
            <label
              className={`mode-card ${mode === option.value ? "selected" : ""}`}
              key={option.value}
            >
              <input
                type="radio"
                name="mode"
                value={option.value}
                checked={mode === option.value}
                disabled={!prefixEnabled && option.value !== "SLASH"}
                onChange={() => {
                  setMode(option.value);
                  setError("");
                  setDirty(true);
                  setSaved(false);
                }}
              />
              <span className="mode-icon">
                <option.icon size={23} />
              </span>
              <strong>{option.title}</strong>
              <span>{option.detail}</span>
              <code>{option.example}</code>
              <span className="radio-indicator">
                {mode === option.value && <Check size={12} />}
              </span>
            </label>
          ))}
        </div>
        {!prefixEnabled && (
          <p className="notice">
            {guild.entitlement.features.includes("CUSTOM_PREFIX")
              ? "Os comandos por prefixo estão indisponíveis na conexão atual do bot."
              : "Seu plano não inclui prefixo personalizado. O comando /ajuda continua disponível. Consulte Planos e cobrança para ver os recursos de cada plano."}
          </p>
        )}
        <div className="prefix-section">
          <div>
            <h3>Seu prefixo</h3>
            <p>Personalize o início do comando neste servidor.</p>
          </div>
          <label className="prefix-field">
            <span className="sr-only">Prefixo do comando</span>
            <input
              value={prefix}
              onChange={(event) => {
                const value = Array.from(event.currentTarget.value)[0] ?? "";
                event.currentTarget.setCustomValidity(
                  value && !isValidPrefix(value) ? prefixValidationMessage : "",
                );
                setPrefix(value);
                setError("");
                setDirty(true);
                setSaved(false);
              }}
              // Um caractere Unicode pode ocupar duas unidades UTF-16.
              maxLength={2}
              aria-describedby="prefix-help"
              required
              disabled={!prefixEnabled}
            />
            <span>ajuda</span>
          </label>
        </div>
        <p className="field-help" id="prefix-help">
          Use apenas um caractere, como !, ? ou @.
        </p>
      </section>
      <div className="save-bar">
        <span className={saved ? "saved-label" : "muted"}>
          {saved ? (
            <>
              <Check size={17} /> Configurações salvas
            </>
          ) : dirty ? (
            "Você tem alterações para salvar."
          ) : (
            "As configurações são exclusivas deste servidor."
          )}
        </span>
        <button className="button primary" disabled={busy || !dirty}>
          {busy ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Save size={17} />
          )}{" "}
          Salvar alterações
        </button>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

export function ClientDialog({
  client,
  guilds,
  onClose,
  onSaved,
  canEdit = true,
  canAccess = true,
}: {
  client?: Client;
  guilds: PortalGuild[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  canEdit?: boolean;
  canAccess?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(client?.guildIds ?? []);
  const [active, setActive] = useState(client?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const body = {
      ...fields,
      ...(canAccess ? { guildIds: selected, active } : {}),
    };
    setBusy(true);
    setError("");
    try {
      await api(
        client ? `/clients/${client.id}` : "/clients",
        client ? "PATCH" : "POST",
        body,
      );
      await onSaved();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="modal client-dialog"
      onCancel={onClose}
      aria-labelledby="client-dialog-title"
    >
      <div className="modal-heading">
        <div>
          <span className="eyebrow">ADMINISTRAÇÃO</span>
          <h2 id="client-dialog-title">
            {client
              ? canEdit || canAccess
                ? "Detalhes e edição do cliente"
                : "Detalhes do cliente"
              : "Novo cliente"}
          </h2>
        </div>
        <button
          className="icon-button"
          type="button"
          onClick={onClose}
          aria-label="Fechar formulário"
        >
          <X size={20} />
        </button>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        {client && (
          <section className="client-identification">
            <span className="eyebrow">IDENTIFICAÇÃO DA CONTA</span>
            <dl>
              <div>
                <dt>ID no Nimbo</dt>
                <dd>
                  <code>{client.id}</code>
                </dd>
              </div>
              <div>
                <dt>Discord</dt>
                <dd>
                  {client.discordUsername
                    ? `@${client.discordUsername}`
                    : client.discordLinked
                      ? "Conta vinculada"
                      : "Sem vínculo"}
                  <small>{client.discordId ?? "Acesso por email"}</small>
                </dd>
              </div>
              <div>
                <dt>Cliente desde</dt>
                <dd>
                  {new Date(client.createdAt).toLocaleDateString("pt-BR")}
                </dd>
              </div>
              <div>
                <dt>Último acesso</dt>
                <dd>
                  {client.lastLoginAt
                    ? new Date(client.lastLoginAt).toLocaleString("pt-BR")
                    : "Não registrado"}
                </dd>
              </div>
            </dl>
          </section>
        )}
        <label>
          Nome
          <input
            name="name"
            disabled={!canAccess}
            defaultValue={client?.name}
            placeholder="Nome do cliente"
            required
            maxLength={80}
            autoComplete="off"
          />
        </label>
        <label>
          Email de acesso
          <input
            name="email"
            disabled={!canAccess}
            defaultValue={client?.email ?? ""}
            type="email"
            placeholder="cliente@exemplo.com"
            required={!client?.discordLinked}
            readOnly={client?.discordLinked}
            maxLength={191}
            autoComplete="off"
          />
        </label>
        <fieldset className="client-contact-fields" disabled={!canEdit}>
          <legend>Contato e identificação</legend>
          <div className="form-grid">
            <label>
              Empresa ou organização
              <input
                name="company"
                defaultValue={client?.company ?? ""}
                maxLength={100}
                placeholder="Opcional"
              />
            </label>
            <label>
              Telefone de contato
              <input
                name="phone"
                type="tel"
                defaultValue={client?.phone ?? ""}
                maxLength={40}
                placeholder="DDD e número"
              />
            </label>
          </div>
          <label>
            Email para cobranças
            <input
              name="billingEmail"
              type="email"
              defaultValue={client?.billingEmail ?? ""}
              maxLength={191}
              placeholder="financeiro@exemplo.com"
            />
          </label>
          <label>
            Observações internas
            <textarea
              name="notes"
              defaultValue={client?.notes ?? ""}
              maxLength={1000}
              rows={3}
              placeholder="Informações úteis para o atendimento deste cliente"
            />
          </label>
          <p className="field-help">
            As observações são visíveis somente para a administração.
          </p>
        </fieldset>
        {canAccess && (!client || client.hasPassword) && (
          <label>
            {client ? "Nova senha" : "Senha de acesso"}
            <input
              name="password"
              type="password"
              minLength={10}
              maxLength={128}
              required={!client}
              autoComplete="new-password"
              placeholder={
                client
                  ? "Preencha para redefinir a senha"
                  : "Pelo menos 10 caracteres"
              }
            />
          </label>
        )}
        {client && canAccess && (
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />{" "}
            Conta ativa
          </label>
        )}
        <fieldset
          className="guild-checks"
          disabled={!canAccess || client?.discordLinked}
        >
          <legend>Servidores do cliente</legend>
          {client?.discordLinked && (
            <p className="field-help">
              Os vínculos desta conta são sincronizados com as permissões do
              Discord.
            </p>
          )}
          {guilds.length ? (
            guilds.map((guild) => (
              <label key={guild.id} className="checkbox-label">
                <input
                  type="checkbox"
                  checked={selected.includes(guild.id)}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, guild.id]
                        : selected.filter((id) => id !== guild.id),
                    )
                  }
                />
                <span>
                  {guild.name}
                  <small className="billing-cell-note">
                    {guild.entitlement.premium
                      ? guild.entitlement.planName
                      : "Free"}{" "}
                    ·{" "}
                    {guild.owner?.name
                      ? `Proprietário: ${guild.owner.name}`
                      : "Proprietário ainda não identificado"}
                  </small>
                </span>
              </label>
            ))
          ) : (
            <p>
              Adicione o Nimbo a um servidor para vinculá-lo a este cliente.
              Você pode fazer isso depois.
            </p>
          )}
        </fieldset>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-footer">
          <button className="button secondary" type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="button primary"
            disabled={busy || (!canEdit && !canAccess)}
          >
            {busy && <LoaderCircle className="spin" size={16} />}
            {client ? "Salvar cliente" : "Cadastrar cliente"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function AccountForm({
  user,
  hasPassword = true,
  discordLinked = false,
  billingEmail = null,
  onSaved,
}: {
  user: PortalUser;
  hasPassword?: boolean;
  discordLinked?: boolean;
  billingEmail?: string | null;
  onSaved: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await api("/account", "PATCH", Object.fromEntries(new FormData(form)));
      await onSaved();
      setSaved(true);
      for (const name of ["password", "currentPassword"]) {
        const input = form.elements.namedItem(name);
        if (input instanceof HTMLInputElement) input.value = "";
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="account-form">
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>Seu perfil</h2>
            <p>Mantenha seus dados de acesso atualizados.</p>
          </div>
          <ShieldCheck size={22} />
        </div>
        <div className="form-grid">
          <label>
            Nome
            <input
              name="name"
              defaultValue={user.name}
              required
              maxLength={80}
              autoComplete="name"
            />
          </label>
          <label>
            Email de acesso
            <input
              name="email"
              type="email"
              readOnly={discordLinked}
              defaultValue={user.email ?? ""}
              required={!discordLinked}
              maxLength={191}
              autoComplete="username"
            />
          </label>
        </div>
      </section>
      {user.role === "CLIENT" && (
        <section className="panel">
          <div className="section-heading">
            <h2>Contato para cobranças</h2>
          </div>
          <label>
            Email para cobranças
            <input
              name="billingEmail"
              type="email"
              maxLength={191}
              defaultValue={billingEmail ?? user.email ?? ""}
              autoComplete="email"
            />
            <small>
              Pode ser diferente do email de acesso. Necessário para contratar
              um plano.
            </small>
          </label>
        </section>
      )}
      {hasPassword && (
        <section className="panel">
          <div className="section-heading">
            <div>
              <h2>Alterar senha</h2>
              <p>Preencha os campos para definir uma nova senha.</p>
            </div>
          </div>
          <div className="form-grid">
            <label>
              Senha atual
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                maxLength={128}
              />
            </label>
            <label>
              Nova senha
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                placeholder="Pelo menos 10 caracteres"
              />
            </label>
          </div>
        </section>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="save-bar">
        <span className="saved-label" role="status">
          {saved && (
            <>
              <Check size={17} /> Dados atualizados
            </>
          )}
        </span>
        <button className="button primary" disabled={busy}>
          {busy ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Save size={17} />
          )}{" "}
          Salvar alterações
        </button>
      </div>
    </form>
  );
}
