import { useState } from "react";
import type { FormEvent } from "react";
import {
  Eye,
  EyeOff,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  LoaderCircle,
} from "lucide-react";
import { api, errorMessage, portalArea } from "./api";
import type { PortalUser } from "../../src/portal/contracts";

export function Auth({
  setup,
  onLogin,
}: {
  setup: boolean;
  onLogin: (user: PortalUser) => void;
}) {
  const admin = portalArea === "admin";
  const needsAdmin = setup && !admin;
  setup = setup && admin;
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: PortalUser }>(
        setup ? "/auth/setup" : "/auth/login",
        "POST",
        Object.fromEntries(form),
      );
      onLogin(result.user);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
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
              <SlidersHorizontal size={17} /> Configuração por servidor
            </span>
            <span>
              <Users size={17} /> Acesso para seus clientes
            </span>
          </div>
        </div>
        <div className="auth-brand-footer">Nimbo · Portal de gerenciamento</div>
      </section>
      <section className="auth-form-side">
        <div className="auth-form-card">
          <div className="auth-icon">
            <ShieldCheck size={25} />
          </div>
          <span className="eyebrow">
            {setup
              ? "PRIMEIRO ACESSO"
              : admin
                ? "ADMINISTRAÇÃO"
                : "ÁREA DO CLIENTE"}
          </span>
          <h2>
            {setup
              ? "Vamos começar?"
              : admin
                ? "Bem-vindo à administração."
                : "Seus servidores esperam você."}
          </h2>
          <p>
            {setup
              ? "Crie sua conta de administrador para preparar o portal do Nimbo."
              : admin
                ? "Entre com sua conta administrativa para gerenciar o Nimbo."
                : "Entre com sua conta de cliente para configurar seus servidores e planos."}
          </p>
          <form onSubmit={(event) => void submit(event)}>
            {setup && (
              <label>
                Seu nome
                <input
                  name="name"
                  autoComplete="name"
                  placeholder="Como podemos chamar você?"
                  required
                  maxLength={80}
                  autoFocus
                />
              </label>
            )}
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder="voce@exemplo.com"
                required
                maxLength={191}
                autoFocus={!setup}
              />
            </label>
            <label>
              Senha
              <div className="password-input">
                <input
                  name="password"
                  aria-label="Senha"
                  type={visible ? "text" : "password"}
                  autoComplete={setup ? "new-password" : "current-password"}
                  placeholder={setup ? "Crie uma senha segura" : "Sua senha"}
                  required
                  minLength={setup ? 10 : 1}
                  maxLength={128}
                />
                <button
                  type="button"
                  aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {setup && <small>Use pelo menos 10 caracteres.</small>}
            </label>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            {needsAdmin && (
              <p role="status">
                O portal está sendo preparado. O primeiro acesso deve ser feito
                pela administração.
              </p>
            )}
            <button
              className="button primary auth-submit"
              disabled={busy || needsAdmin}
            >
              {busy && <LoaderCircle className="spin" size={17} />}
              {setup ? "Criar conta e abrir portal" : "Entrar no portal"}
            </button>
          </form>
          <div className="auth-help">
            <ShieldCheck size={16} />
            <span>
              {setup
                ? "Esta conta terá acesso à administração do Nimbo."
                : "Precisa de acesso? Fale com a administração do Nimbo."}
            </span>
          </div>
          <a
            className="text-link switch-portal"
            href={admin ? "/clientes" : "/administracao"}
          >
            {admin ? "Ir para a área do cliente" : "Ir para a administração"}
          </a>
        </div>
        <div className="auth-bottom">Seu servidor, do seu jeito.</div>
      </section>
    </main>
  );
}
