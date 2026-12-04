import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Eye,
  EyeOff,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  LoaderCircle,
  ArrowRight,
  MessageCircle,
} from "lucide-react";
import { api, apiBase, errorMessage, portalArea } from "./api";
import type { PortalUser } from "../../src/portal/contracts";

type Mode = "login" | "request" | "register" | "forgot" | "reset";
function fromHash() {
  const [path, query] = window.location.hash.slice(1).split("?");
  const params = new URLSearchParams(query);
  return {
    mode:
      path === "cadastro"
        ? params.get("token")
          ? "register"
          : "request"
        : path === "recuperar"
          ? params.get("token")
            ? "reset"
            : "forgot"
          : "login",
    token: params.get("token") ?? "",
    error:
      path === "discord-error"
        ? (params.get("message")?.slice(0, 500) ??
          "Não foi possível conectar ao Discord.")
        : "",
  } as { mode: Mode; token: string; error: string };
}
function invitationToken(input: string) {
  if (/^[a-f0-9]{64}$/u.test(input)) return input;
  try {
    return (
      new URLSearchParams(new URL(input).hash.split("?")[1]).get("token") ?? ""
    );
  } catch {
    return "";
  }
}
export function Auth({
  setup,
  onLogin,
}: {
  setup: boolean;
  onLogin: (user: PortalUser) => void;
}) {
  const admin = portalArea === "admin",
    initial = fromHash();
  const [mode, setMode] = useState<Mode>(admin ? initial.mode : "login");
  const [token, setToken] = useState(initial.token);
  const [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(initial.error),
    [notice, setNotice] = useState("");
  const [legacy, setLegacy] = useState(Boolean(initial.error));
  const [options, setOptions] = useState({
    discordReady: false,
    recoveryReady: false,
  });
  const [invite, setInvite] = useState<{
    name: string;
    email: string;
    adminRoleName?: string;
  }>();
  const bootstrap = setup && admin && mode === "login";
  useEffect(() => {
    void api<typeof options>("/auth/options")
      .then(setOptions)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const update = () => {
      const next = fromHash();
      setMode(admin ? next.mode : "login");
      setToken(next.token);
      setError(next.error);
      setInvite(undefined);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [admin]);
  useEffect(() => {
    let active = true;
    if (mode === "register" && token)
      void api<{ name: string; email: string }>("/auth/invite", "POST", {
        token,
      })
        .then((value) => {
          if (active) setInvite(value);
        })
        .catch((failure) => {
          if (active) setError(errorMessage(failure));
        });
    return () => {
      active = false;
    };
  }, [mode, token]);
  function change(next: Mode) {
    setMode(next);
    setToken("");
    setInvite(undefined);
    setError("");
    setNotice("");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${next === "request" || next === "register" ? "#cadastro" : next === "forgot" || next === "reset" ? "#recuperar" : "#login"}`,
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (
      (mode === "reset" || (mode === "register" && invite)) &&
      fields.password !== fields.confirmPassword
    ) {
      setError("As senhas precisam ser iguais.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "register" && !invite) {
        const value = invitationToken(String(fields.invitation ?? "").trim());
        const preview = await api<{ name: string; email: string }>(
          "/auth/invite",
          "POST",
          { token: value },
        );
        setToken(value);
        setInvite(preview);
      } else if (mode !== "login") {
        const path =
          mode === "request"
            ? "access-request"
            : mode === "forgot"
              ? "forgot"
              : mode === "register"
                ? "register"
                : "reset";
        const result = await api<{ message: string }>(`/auth/${path}`, "POST", {
          ...fields,
          token,
        });
        if (mode === "register" || mode === "reset") change("login");
        setNotice(result.message);
      } else {
        const result = await api<{ user: PortalUser }>(
          bootstrap ? "/auth/setup" : "/auth/login",
          "POST",
          fields,
        );
        onLogin(result.user);
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const title =
    mode === "request"
      ? "Solicite seu acesso."
      : mode === "register"
        ? "Crie sua conta."
        : mode === "forgot"
          ? "Vamos recuperar seu acesso."
          : mode === "reset"
            ? "Defina sua nova senha."
            : bootstrap
              ? "Vamos começar?"
              : admin
                ? "Bem-vindo à administração."
                : "Seus servidores esperam você.";
  const description =
    mode === "request"
      ? "Seu acesso será analisado por um administrador. Após a aprovação, você receberá um convite para criar sua senha."
      : mode === "register"
        ? "Use o convite aprovado pela administração para concluir seu cadastro."
        : mode === "forgot"
          ? "Informe o email da sua conta administrativa para receber um link de recuperação."
          : mode === "reset"
            ? "Crie uma senha segura. O link é de uso único e as sessões anteriores serão encerradas."
            : bootstrap
              ? "Crie a primeira conta administrativa no computador que executa o Nimbo."
              : admin
                ? "Entre com sua conta administrativa para gerenciar o Nimbo."
                : "Entre pelo Discord, escolha seu servidor e comece com os recursos Free.";
  return (
    <main className="auth-layout">
      <section className="auth-brand">
        <a className="wordmark" href="/" aria-label="Nimbo, início">
          <img src="/assets/nimbo-icon.png" alt="" width={42} height={42} />
          <span>
            nimbo<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="auth-presentation">
          <img
            className="auth-mascot"
            src="/assets/nimbo-avatar.png"
            alt="Nimbo, mascote de nuvem robótica"
          />
          <h1>
            Suas comunidades.
            <br />
            <span>Em boas mãos.</span>
          </h1>
          <p>
            Um lugar para gerenciar clientes, organizar servidores e deixar o
            Nimbo com a sua cara.
          </p>
          <div className="auth-features">
            <span>
              <SlidersHorizontal size={17} />
              Configuração por servidor
            </span>
            <span>
              <Users size={17} />
              Acesso para seus clientes
            </span>
          </div>
        </div>
        <div className="auth-brand-footer">Nimbo · Portal de gerenciamento</div>
      </section>
      <section className="auth-form-side">
        <div className="auth-form-card">
          <nav className="auth-area-nav" aria-label="Escolher área do portal">
            <a
              href="/clientes"
              className={!admin ? "active" : ""}
              aria-current={!admin ? "page" : undefined}
            >
              Clientes
            </a>
            <a
              href="/administracao"
              className={admin ? "active" : ""}
              aria-current={admin ? "page" : undefined}
            >
              Administração
            </a>
          </nav>
          <div className="auth-icon">
            <ShieldCheck size={25} />
          </div>
          <span className="eyebrow">
            {bootstrap
              ? "PRIMEIRO ACESSO"
              : admin
                ? "ADMINISTRAÇÃO"
                : "ÁREA DO CLIENTE"}
          </span>
          <h2>{title}</h2>
          <p>{description}</p>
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
          {!admin && (
            <div className="discord-login">
              <a
                className={`button discord-button ${options.discordReady ? "" : "disabled"}`}
                href={
                  options.discordReady
                    ? `${apiBase}/auth/discord/start`
                    : undefined
                }
                aria-disabled={!options.discordReady}
              >
                <MessageCircle size={20} />
                Entrar com Discord
                <ArrowRight size={17} />
              </a>
              {!options.discordReady && (
                <p className="notice">
                  O acesso pelo Discord está em preparação. Se você já possui
                  uma conta por email, pode usá-la abaixo.
                </p>
              )}
              <ol>
                <li>Autorize sua conta no Discord.</li>
                <li>Escolha um servidor que você pode gerenciar.</li>
                <li>Adicione o Nimbo e comece no Free.</li>
              </ol>
              <button
                type="button"
                className="text-link"
                aria-expanded={legacy}
                onClick={() => setLegacy(!legacy)}
              >
                {legacy
                  ? "Ocultar acesso por email"
                  : "Já tenho uma conta por email"}
              </button>
            </div>
          )}
          {(admin || legacy) && (
            <>
              {admin && !bootstrap && (
                <div className="auth-action-tabs" aria-label="Ações da conta">
                  <button
                    type="button"
                    className={mode === "login" ? "active" : ""}
                    onClick={() => change("login")}
                  >
                    Entrar
                  </button>
                  <button
                    type="button"
                    className={
                      mode === "request" || mode === "register" ? "active" : ""
                    }
                    onClick={() => change("request")}
                  >
                    Cadastre-se
                  </button>
                </div>
              )}
              <form
                onSubmit={(event) => void submit(event)}
                key={`${mode}-${Boolean(invite)}`}
              >
                {mode === "register" && invite?.adminRoleName && (
                  <p className="info-note">
                    Cargo do convite: <strong>{invite.adminRoleName}</strong>
                  </p>
                )}
                {(bootstrap ||
                  mode === "request" ||
                  (mode === "register" && invite)) && (
                  <label>
                    Seu nome
                    <input
                      name="name"
                      required
                      maxLength={80}
                      autoComplete="name"
                      defaultValue={invite?.name}
                    />
                  </label>
                )}
                {mode === "register" && !invite ? (
                  <label>
                    Link ou código do convite
                    <input
                      name="invitation"
                      required
                      autoComplete="off"
                      placeholder="Cole o convite recebido"
                      defaultValue={token}
                    />
                  </label>
                ) : (
                  mode !== "reset" && (
                    <label>
                      Email
                      <input
                        name="email"
                        type="email"
                        required
                        maxLength={191}
                        autoComplete="username"
                        defaultValue={invite?.email}
                        readOnly={mode === "register"}
                      />
                    </label>
                  )
                )}
                {(mode === "login" ||
                  mode === "reset" ||
                  (mode === "register" && invite)) && (
                  <>
                    <label>
                      Senha
                      <div className="password-input">
                        <input
                          name="password"
                          aria-label="Senha"
                          type={visible ? "text" : "password"}
                          autoComplete={
                            mode === "login" && !bootstrap
                              ? "current-password"
                              : "new-password"
                          }
                          required
                          minLength={bootstrap || mode !== "login" ? 10 : 1}
                          maxLength={128}
                        />
                        <button
                          type="button"
                          aria-label={
                            visible ? "Ocultar senha" : "Mostrar senha"
                          }
                          onClick={() => setVisible(!visible)}
                        >
                          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                      {(bootstrap || mode !== "login") && (
                        <small>Use pelo menos 10 caracteres.</small>
                      )}
                    </label>
                    {mode !== "login" && (
                      <label>
                        Confirme a senha
                        <input
                          name="confirmPassword"
                          type="password"
                          autoComplete="new-password"
                          required
                          minLength={10}
                          maxLength={128}
                        />
                      </label>
                    )}
                  </>
                )}
                {mode === "forgot" && !options.recoveryReady && (
                  <p className="notice">
                    A recuperação por email ainda não está disponível. Fale com
                    o responsável pelo Nimbo para recuperar seu acesso.
                  </p>
                )}
                <button
                  className="button primary auth-submit"
                  disabled={
                    busy || (mode === "forgot" && !options.recoveryReady)
                  }
                >
                  {busy && <LoaderCircle className="spin" size={17} />}
                  {bootstrap
                    ? "Criar primeira conta"
                    : mode === "request"
                      ? "Solicitar cadastro"
                      : mode === "register"
                        ? invite
                          ? "Criar conta administrativa"
                          : "Validar convite"
                        : mode === "forgot"
                          ? "Enviar link de recuperação"
                          : mode === "reset"
                            ? "Salvar nova senha"
                            : "Entrar no portal"}
                </button>
              </form>
              {admin && (
                <div className="auth-account-links">
                  {mode === "login" ? (
                    <button
                      className="text-link"
                      type="button"
                      onClick={() => change("forgot")}
                    >
                      Esqueci minha senha
                    </button>
                  ) : (
                    <button
                      className="text-link"
                      type="button"
                      onClick={() => change("login")}
                    >
                      Voltar para o login
                    </button>
                  )}
                  {mode === "request" && (
                    <button
                      className="text-link"
                      type="button"
                      onClick={() => change("register")}
                    >
                      Já tenho um convite
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <div className="auth-help">
            <ShieldCheck size={16} />
            <span>
              {admin
                ? "Novos administradores precisam de um convite aprovado."
                : "O painel usa suas permissões do Discord para liberar cada servidor."}
            </span>
          </div>
        </div>
        <div className="auth-bottom">Seu servidor, do seu jeito.</div>
      </section>
    </main>
  );
}
