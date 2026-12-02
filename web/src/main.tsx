import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import { api, errorMessage } from "./api";
import { Auth } from "./Auth";
import { Dashboard } from "./Dashboard";
import type { PortalUser } from "../../src/portal/contracts";
import "./styles.css";

function App() {
  const [session, setSession] = useState<{
    setupRequired: boolean;
    user: PortalUser | null;
  }>();
  const [error, setError] = useState("");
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
  if (!session.user)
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
