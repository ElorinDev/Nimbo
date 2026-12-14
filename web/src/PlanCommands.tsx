import { useEffect, useState } from "react";
import { Search, Save, Check, LockKeyhole } from "lucide-react";
import {
  commandCatalog,
  missingFeatures,
  type CommandPlan,
} from "../../src/command-catalog";
import { modules } from "../../src/community/modules";
import { api, errorMessage } from "./api";
import "./plan-commands.css";

const groups = [...new Set(commandCatalog.map(([, group]) => group))];
const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

export function PlanCommands({ editable }: { editable: boolean }) {
  const [plans, setPlans] = useState<CommandPlan[]>([]);
  const [selected, select] = useState("");
  const [draft, setDraft] = useState<CommandPlan>();
  const [query, search] = useState("");
  const [group, filter] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api<CommandPlan[]>("/billing/commands");
        if (active) {
          setPlans(data);
          setError("");
        }
      } catch (e) {
        if (active) setError(errorMessage(e));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  const saved = plans.find((p) => p.id === selected) ?? plans[0];
  const plan = draft ?? saved;
  if (!plan)
    return (
      <section className="panel" role="status">
        {error || "Carregando comandos…"}
      </section>
    );
  const blocked = plan.blocked;
  const changed = !!draft && draft.revision !== saved?.revision;
  function toggle(p: CommandPlan, name: string) {
    setNotice("");
    const next = p.blocked.includes(name)
      ? p.blocked.filter((k) => k !== name)
      : [...p.blocked, name];
    setDraft(
      saved?.revision === p.revision &&
        saved.blocked.length === next.length &&
        saved.blocked.every((k) => next.includes(k))
        ? undefined
        : { ...p, blocked: next },
    );
  }
  async function save(p: CommandPlan) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await api<CommandPlan>(
        "/billing/plans/" + encodeURIComponent(p.id) + "/commands",
        "PATCH",
        { revision: p.revision, blocked: p.blocked },
      );
      setPlans((rows) =>
        rows.map((row) => (row.id === result.id ? result : row)),
      );
      setDraft(undefined);
      setNotice("Comandos de " + result.name + " atualizados.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const visible = commandCatalog.filter(
    ([key, g, text]) =>
      (!group || g === group) &&
      normalize("/" + key + " " + g + " " + text).includes(
        normalize(query.trim()),
      ),
  );
  const enabled = commandCatalog.filter(
    (spec) =>
      !blocked.includes(spec[0]) &&
      !missingFeatures(spec, plan.features).length,
  ).length;
  return (
    <section className="panel plan-commands">
      <div className="pc-head">
        <label>
          Plano
          <select
            aria-label="Plano"
            value={plan.id}
            disabled={busy || !!draft}
            onChange={(e) => {
              select(e.target.value);
              setNotice("");
            }}
          >
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.id === "nimbo-premium" ? " (legado)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Categoria
          <select value={group} onChange={(e) => filter(e.target.value)}>
            <option value="">Todas as categorias</option>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <label>
          Buscar comando
          <span className="pc-search">
            <Search size={17} />
            <input
              type="search"
              placeholder="Nome ou descrição"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </span>
        </label>
      </div>
      <div className="pc-summary">
        <strong>
          {enabled} de {commandCatalog.length} comandos liberados
        </strong>
        <span>
          <LockKeyhole size={14} /> /ajuda sempre disponível
        </span>
      </div>
      <p>
        O bloqueio vale para barra e prefixo. Os painéis e as automações
        continuam sujeitos às funções do plano e às permissões do Discord. Para
        ajustar funções e limites, abra <a href="#billing">Planos e cobrança</a>
        .
      </p>
      {!editable && <p>Seu cargo permite apenas consultar os comandos.</p>}
      {!visible.length && (
        <p role="status">Nenhum comando corresponde aos filtros.</p>
      )}
      {groups.map((g) => {
        const items = visible.filter(([, category]) => category === g);
        if (!items.length) return null;
        return (
          <section key={g} className="pc-group">
            <h3>{g}</h3>
            {items.map((spec) => {
              const [name, , description] = spec;
              const missing = missingFeatures(spec, plan.features);
              const on = !blocked.includes(name) && !missing.length;
              return (
                <label className="pc-row" key={name}>
                  <code>/{name}</code>
                  <span>
                    {description}
                    {missing.length > 0 && (
                      <small>
                        Requer{" "}
                        {missing
                          .map((group) =>
                            group
                              .map((f) => modules[f]?.name ?? f)
                              .join(" ou "),
                          )
                          .join(", ")}{" "}
                        em Planos e cobrança.
                      </small>
                    )}
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={"/" + name + " em " + plan.name}
                    checked={on}
                    disabled={!editable || busy || !!missing.length}
                    onChange={() => toggle(plan, name)}
                  />
                </label>
              );
            })}
          </section>
        );
      })}
      <div className="pc-footer">
        <div aria-live="polite">
          {error ? (
            <span className="pc-error" role="alert">
              {error}
            </span>
          ) : changed ? (
            <span className="pc-error">
              O plano mudou. Descarte o rascunho para consultar a versão atual.
            </span>
          ) : notice ? (
            <span className="pc-success">
              <Check size={16} />
              {notice}
            </span>
          ) : draft ? (
            "Salve ou descarte antes de trocar de plano."
          ) : null}
        </div>
        {editable && (
          <>
            {draft && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setDraft(undefined);
                  setError("");
                }}
              >
                Descartar
              </button>
            )}
            <button
              type="button"
              className="button primary"
              disabled={!draft || busy || changed}
              onClick={() => void save(plan)}
            >
              <Save size={16} />
              {busy ? "Salvando…" : "Salvar comandos"}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
