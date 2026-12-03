import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import { api, errorMessage } from "./api";
import { Auth } from "./Auth";
import { Dashboard } from "./Dashboard";
import type { PortalUser } from "../../src/portal/contracts";
import "./styles.css";

function App() {
  if (
    !["/clientes", "/administracao"].includes(
      window.location.pathname.replace(/\/$/u, ""),
    )
  )
    return <PortalEntrance />;
  return <PortalApp />;
}

function PortalEntrance() {
  return (
    <main className="entrance-page">
      <a className="entrance-brand" href="/">
        nimbo<span>.</span>
      </a>
      <div className="entrance-intro">
        <img src="/assets/nimbo-avatar.png" alt="Mascote Nimbo" />
        <span className="eyebrow">CADA COMUNIDADE, UM UNIVERSO</span>
        <h1>
          Seu próximo passo
          <br />
          <span>começa no Nimbo.</span>
        </h1>
        <p>Escolha seu acesso para continuar.</p>
      </div>
      <div className="entrance-options">
        <a href="/clientes" className="entrance-card">
          <span className="entrance-symbol">01</span>
          <h2>Sou cliente</h2>
          <p>Seus servidores, configurações e planos em um só lugar.</p>
          <strong>
            Acessar meus servidores <span aria-hidden="true">↗</span>
          </strong>
        </a>
        <a href="/administracao" className="entrance-card admin">
          <span className="entrance-symbol">02</span>
          <h2>Administração</h2>
          <p>
            Gerencie clientes, configure os planos e acompanhe as cobranças.
          </p>
          <strong>
            Entrar na administração <span aria-hidden="true">↗</span>
          </strong>
        </a>
      </div>
      <footer>Nimbo · Uma nova conexão para sua comunidade.</footer>
    </main>
  );
}

function PortalApp() {
  const [session, setSession] = useState<{
    setupRequired: boolean;
    user: PortalUser | null;
  }>();
  const [error, setError] = useState("");
  const [authLink, setAuthLink] = useState(() =>
    /^#(cadastro|recuperar)/u.test(window.location.hash),
  );
  useEffect(() => {
    const update = () =>
      setAuthLink(/^#(cadastro|recuperar)/u.test(window.location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  async function load() {
    setError("");
    try {
      setSession(await api("/session"));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (error)
    return (
      <main className="loading-page">
        <img src="/assets/nimbo-avatar.png" alt="Nimbo" />
        <h1>Vamos tentar de novo?</h1>
        <p role="alert">{error}</p>
        <button className="button primary" onClick={() => void load()}>
          Reconectar
        </button>
      </main>
    );
  if (!session)
    return (
      <main className="loading-page" aria-live="polite">
        <img src="/assets/nimbo-avatar.png" alt="Nimbo" />
        <span className="spinner" />
        <p>Preparando seu portal…</p>
      </main>
    );
  if (!session.user || authLink)
    return (
      <Auth
        setup={session.setupRequired}
        onLogin={(user) => {
          window.location.hash = "overview";
          setSession({ setupRequired: false, user });
        }}
      />
    );
  return (
    <Dashboard
      key={session.user.id}
      user={session.user}
      onLogout={() => setSession({ setupRequired: false, user: null })}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
