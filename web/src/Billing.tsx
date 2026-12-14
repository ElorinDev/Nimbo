import { modules, limitLabel } from "../../src/community/modules";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Check,
  CreditCard,
  Crown,
  Download,
  LoaderCircle,
  Plus,
  ShieldCheck,
  X,
} from "lucide-react";
import type {
  BillingOverview,
  BillingPlan,
  Overview,
} from "../../src/portal/contracts";
import { api, apiBase, errorMessage } from "./api";
import { can } from "../../src/admin-permissions";

const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const period = (months: number) => (months === 1 ? "mês" : `${months} meses`);
const cycles = [
  { months: 1, label: "Mensal" },
  { months: 3, label: "Trimestral" },
  { months: 6, label: "Semestral" },
  { months: 12, label: "Anual" },
];
const formats = [
  { code: "ACTIVITY_EXPORT", format: "json" },
  { code: "ACTIVITY_CSV", format: "csv" },
];
const day = (date: string) => new Date(date).toLocaleDateString("pt-BR");
const states: Record<string, string> = {
  CREATING: "Em conciliação",
  PENDING: "Aguardando pagamento",
  AUTHORIZED: "Recorrência autorizada",
  PAUSED: "Pausada",
  CANCELLED: "Cancelada",
  FAILED: "Criação recusada",
  approved: "Pago",
  pending: "Pendente",
  in_process: "Em processamento",
  rejected: "Recusado",
  refunded: "Reembolsado",
  charged_back: "Contestado",
  cancelled: "Cancelado",
};

function PlanEditor({
  plan,
  features,
  onClose,
  onSaved,
}: {
  plan: BillingPlan | null;
  features: BillingOverview["features"];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const free = plan?.code === "FREE";
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("Geral");
  const groups = [
    "Geral",
    ...new Set(Object.values(modules).map((m) => m.group)),
  ];
  const [enabled, setEnabled] = useState(plan?.features ?? ["CUSTOM_PREFIX"]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const prices = [];
    for (const { months, label } of cycles) {
      const amount = String(data.get(`price-${months}`) ?? "")
        .trim()
        .replace(",", ".");
      if (!amount) continue;
      if (!/^\d{1,5}(\.\d{1,2})?$/u.test(amount)) {
        setError(
          `${label} • Informe o valor em reais com até duas casas decimais.`,
        );
        return;
      }
      prices.push({
        everyMonths: months,
        amountCents: Math.round(Number(amount) * 100),
      });
    }
    const limits = Object.fromEntries(
      features
        .filter(
          ({ code }) =>
            enabled.includes(code) &&
            (modules[code]?.unit || formats.some((f) => f.code === code)),
        )
        .map(({ code }) => [code, Number(data.get(`limit-${code}`))]),
    );
    setBusy(true);
    setError("");
    try {
      await api(
        plan ? `/billing/plans/${plan.id}` : "/billing/plans",
        plan ? "PATCH" : "POST",
        {
          name: data.get("name"),
          description: data.get("description"),
          active: free || data.get("active") === "on",
          prices,
          limits,
          revision: plan?.revision,
          features: enabled,
        },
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
    <div className="billing-editor panel">
      <div className="section-heading">
        <h2>{plan ? `Editar ${plan.name}` : "Novo plano premium"}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Fechar edição do plano"
        >
          <X size={20} />
        </button>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <div className="billing-form-grid">
          <label>
            Nome do plano
            <input
              autoFocus
              name="name"
              required
              maxLength={60}
              defaultValue={plan?.name ?? ""}
            />
          </label>
          <label>
            Descrição
            <input
              name="description"
              maxLength={300}
              defaultValue={plan?.description ?? ""}
            />
          </label>
        </div>
        {!free && (
          <fieldset>
            <legend>Preços por período</legend>
            <p>
              Informe o total da cobrança em reais. Deixe em branco para retirar
              um período de novas vendas.
            </p>
            <div className="billing-prices">
              {cycles.map(({ months, label }) => {
                const price = plan?.prices.find(
                  (p) => p.everyMonths === months,
                );
                return (
                  <label key={months}>
                    {label} (R$)
                    <input
                      name={`price-${months}`}
                      inputMode="decimal"
                      placeholder="Sem oferta"
                      defaultValue={
                        price
                          ? (price.amountCents / 100)
                              .toFixed(2)
                              .replace(".", ",")
                          : ""
                      }
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <fieldset>
          <legend>Recursos incluídos</legend>
          <p>
            O comando /ajuda, o portal e a consulta do servidor estão sempre
            disponíveis.
          </p>
          <div className="module-filters">
            <select
              aria-label="Grupo de funções"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setQuery("");
              }}
            >
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <input
              aria-label="Buscar função"
              type="search"
              placeholder="Buscar em todas as categorias"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <p>{enabled.length} funções incluídas neste plano</p>
          {features.map((feature) => {
            const spec = modules[feature.code];
            const visible = query
              ? feature.name
                  .toLocaleLowerCase()
                  .includes(query.toLocaleLowerCase())
              : (spec?.group ?? "Geral") === group;
            return (
              <div
                key={feature.code}
                className="plan-resource"
                hidden={!visible}
              >
                <label className="billing-checkbox">
                  <input
                    type="checkbox"
                    checked={enabled.includes(feature.code)}
                    onChange={(event) =>
                      setEnabled(
                        event.target.checked
                          ? [...enabled, feature.code]
                          : enabled.filter((code) => code !== feature.code),
                      )
                    }
                  />
                  <span>
                    <strong>{feature.name}</strong>
                    <small>{feature.description}</small>
                  </span>
                </label>
                {(spec?.unit ||
                  formats.some((row) => row.code === feature.code)) && (
                  <label
                    hidden={!enabled.includes(feature.code)}
                    className="resource-limit"
                  >
                    {spec?.unit || "Eventos por arquivo"}
                    <input
                      type="number"
                      name={`limit-${feature.code}`}
                      aria-label={`Limite • ${feature.name}`}
                      onInvalid={() => {
                        if (!visible) {
                          setGroup(spec?.group ?? "Geral");
                          setQuery("");
                          setError("Confira o limite de " + feature.name + ".");
                        }
                      }}
                      required
                      min={spec?.unlimited ? 0 : 1}
                      max={spec?.max ?? 5000}
                      disabled={!enabled.includes(feature.code)}
                      defaultValue={
                        plan?.limits[feature.code] ?? spec?.initial ?? 1000
                      }
                    />
                    <small>
                      De 1 a {(spec?.max ?? 5000).toLocaleString("pt-BR")}
                      {spec?.unlimited ? " ou 0 para ilimitado" : ""}
                    </small>
                  </label>
                )}
              </div>
            );
          })}
        </fieldset>
        {!free && (
          <label className="billing-checkbox">
            <input
              type="checkbox"
              name="active"
              defaultChecked={plan?.active ?? true}
            />
            <span>Disponível para novas assinaturas</span>
          </label>
        )}
        <p className="billing-note">
          Novos valores e períodos valem para novas assinaturas. Assinaturas
          existentes mantêm o preço contratado. Alterações de funções e limites
          são aplicadas a todos os servidores deste plano.
        </p>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="billing-actions">
          <button className="button primary" disabled={busy}>
            {busy && <LoaderCircle size={17} className="spin" />}Salvar plano
          </button>
          <button className="button secondary" type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}

export function Billing({
  overview,
  onChanged,
}: {
  overview: Overview;
  onChanged: () => Promise<void>;
}) {
  const admin = overview.user.role === "ADMIN";
  const access = overview.user.adminAccess;
  const [data, setData] = useState<BillingOverview>();
  const [guildId, setGuildId] = useState(overview.guilds[0]?.id ?? "");
  const [edit, setEdit] = useState<BillingPlan | null | undefined>();
  const [selected, setSelected] = useState<BillingPlan>();
  const [cycle, setCycle] = useState(1);
  const [consent, setConsent] = useState(false);
  const [cancelId, setCancelId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const refresh = useCallback(async () => {
    const next = await api<BillingOverview>("/billing");
    setData(next);
  }, []);
  useEffect(() => {
    let mounted = true;
    const load = () =>
      api<BillingOverview>("/billing")
        .then((next) => {
          if (mounted) setData(next);
        })
        .catch((failure) => {
          if (mounted) setError(errorMessage(failure));
        });
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    setSelected(undefined);
    setConsent(false);
  }, [guildId]);
  const available = cycles.filter(({ months }) =>
    data?.plans.some((plan) =>
      plan.prices.some((price) => price.everyMonths === months),
    ),
  );
  const months = available.some((row) => row.months === cycle)
    ? cycle
    : (available[0]?.months ?? 1);
  const stale =
    selected &&
    !data?.plans.some(
      (plan) => plan.id === selected.id && plan.revision === selected.revision,
    );
  async function action(
    key: string,
    run: () => Promise<void>,
    message: string,
  ) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await run();
      await refresh();
      await onChanged();
      setNotice(message);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy("");
    }
  }
  async function subscribe() {
    if (!selected?.price || stale) return;
    await action(
      "checkout",
      async () => {
        const result = await api<{ checkoutUrl: string }>(
          "/billing/checkout",
          "POST",
          {
            guildId,
            planId: selected.id,
            priceId: selected.price!.id,
            revision: selected.revision,
            consent,
          },
        );
        window.location.assign(result.checkoutUrl);
      },
      "Checkout preparado. Conclua a autorização no Mercado Pago.",
    );
  }
  const guildName = (id: string) =>
    overview.guilds.find((guild) => guild.id === id)?.name ?? id;
  const entitlement = data?.entitlements.find((row) => row.guildId === guildId);
  const guildSubscriptions =
    data?.subscriptions.filter(
      (row) => admin || !guildId || row.guildId === guildId,
    ) ?? [];
  const invoices =
    data?.invoices.filter(
      (row) => admin || !guildId || row.guildId === guildId,
    ) ?? [];
  return (
    <div className="billing-page">
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="billing-success" role="status">
          <Check size={17} />
          {notice}
        </div>
      )}
      {!data ? (
        <section className="panel empty-state">
          <LoaderCircle className="spin" />
          <p>Carregando planos e cobranças…</p>
          <button
            className="button secondary"
            onClick={() =>
              void action("refresh", refresh, "Cobranças atualizadas.")
            }
          >
            Tentar novamente
          </button>
        </section>
      ) : (
        <>
          {!data.ready && (
            <aside className="billing-warning">
              <ShieldCheck size={22} />
              <div>
                <strong>
                  {admin
                    ? "Integração de pagamento pendente"
                    : "Assinaturas em preparação"}
                </strong>
                <p>
                  {admin
                    ? `Configure ${data.missing.join(", ")} para habilitar o checkout e receber confirmações automáticas.`
                    : "Você já pode usar os recursos Free. A administração está preparando os pagamentos premium."}
                </p>
              </div>
            </aside>
          )}
          {admin ? (
            <div className="billing-summary">
              <article>
                <span>Servidores Premium</span>
                <strong>
                  {data.entitlements.filter((row) => row.premium).length}
                </strong>
              </article>
              <article>
                <span>Servidores Free</span>
                <strong>
                  {data.entitlements.filter((row) => !row.premium).length}
                </strong>
              </article>
              <article>
                <span>Cobranças pendentes exibidas</span>
                <strong>
                  {
                    data.invoices.filter((row) =>
                      ["pending", "in_process"].includes(row.status),
                    ).length
                  }
                </strong>
              </article>
              <article>
                <span>Provedor de pagamentos</span>
                <strong className="provider-name">Mercado Pago</strong>
              </article>
            </div>
          ) : (
            <section className="panel billing-server">
              <label>
                Escolha seu servidor
                <select
                  aria-label="Servidor da assinatura"
                  value={guildId}
                  onChange={(event) => setGuildId(event.target.value)}
                >
                  <option value="">Todas as minhas cobranças</option>
                  {overview.guilds.map((guild) => (
                    <option value={guild.id} key={guild.id}>
                      {guild.name}
                    </option>
                  ))}
                </select>
              </label>
              <div>
                <span
                  className={`status-tag ${entitlement?.premium ? "premium-tag" : "neutral"}`}
                >
                  <Crown size={14} />
                  {entitlement?.planName ?? "Free"}
                </span>
                <p>
                  {entitlement?.paidUntil
                    ? `Acesso pago até ${day(entitlement.paidUntil)}.`
                    : "Recursos gratuitos disponíveis para começar."}
                </p>
              </div>
            </section>
          )}
          <div className="section-heading">
            <div>
              <h2>
                {admin
                  ? "Seu catálogo de planos"
                  : "Um plano para cada comunidade"}
              </h2>
              <p>
                {admin
                  ? "Configure preços, funções e limites por servidor."
                  : "Cada assinatura vale para um servidor. Cobrança recorrente em reais."}
              </p>
            </div>
            {admin && can(access, "PLANS_CREATE") && (
              <button className="button primary" onClick={() => setEdit(null)}>
                <Plus size={17} />
                Novo plano
              </button>
            )}
          </div>
          {edit !== undefined && (
            <PlanEditor
              key={edit?.id ?? "new"}
              plan={edit}
              features={data.features}
              onClose={() => setEdit(undefined)}
              onSaved={async () => {
                await refresh();
                await onChanged();
                setNotice(
                  "Plano salvo. Os preços contratados foram preservados.",
                );
              }}
            />
          )}
          {available.length > 0 && (
            <div
              className="plan-cycles"
              role="group"
              aria-label="Período de cobrança"
            >
              {available.map((row) => (
                <button
                  type="button"
                  key={row.months}
                  aria-pressed={row.months === months}
                  onClick={() => {
                    setCycle(row.months);
                    setSelected(undefined);
                    setConsent(false);
                  }}
                >
                  {row.label}
                </button>
              ))}
            </div>
          )}
          <div className="plan-grid">
            {data.plans
              .filter((plan) => plan.code === "FREE" || plan.prices.length)
              .map((item) => {
                const plan = {
                  ...item,
                  price:
                    item.prices.find((price) => price.everyMonths === months) ??
                    null,
                };
                return (
                  <article
                    key={plan.id}
                    className={`plan-card ${plan.code !== "FREE" ? "paid" : ""}`}
                  >
                    <div className="plan-top">
                      <span className="plan-icon">
                        {plan.code === "FREE" ? (
                          <ShieldCheck size={22} />
                        ) : (
                          <Crown size={22} />
                        )}
                      </span>
                      {plan.code === "PLUS" && plan.active && plan.price && (
                        <span className="status-tag recommended">
                          Recomendado
                        </span>
                      )}
                      {!plan.active && (
                        <span className="status-tag neutral">Indisponível</span>
                      )}
                    </div>
                    <h3>{plan.name}</h3>
                    <p>{plan.description}</p>
                    <div className="plan-price">
                      {plan.price || plan.code === "FREE" ? (
                        <strong>{money(plan.price?.amountCents ?? 0)}</strong>
                      ) : null}
                      <span>
                        {plan.price
                          ? `/ ${period(plan.price.everyMonths)}`
                          : plan.code === "FREE"
                            ? "/ sem cobrança"
                            : "Sem oferta neste período"}
                      </span>
                    </div>
                    <ul>
                      <li>
                        <Check size={16} />
                        Comando /ajuda e portal
                      </li>
                      <li>
                        <Check size={16} />
                        Consulta do servidor
                      </li>
                      {data.features
                        .filter(
                          (feature) =>
                            plan.features.includes(feature.code) &&
                            !modules[feature.code],
                        )
                        .map((feature) => (
                          <li key={feature.code}>
                            <Check size={16} />
                            {feature.name}
                            {plan.limits[feature.code]
                              ? ` · até ${plan.limits[feature.code]!.toLocaleString("pt-BR")} eventos`
                              : ""}
                          </li>
                        ))}
                      {Array.from(
                        new Set(Object.values(modules).map((m) => m.group)),
                      ).map((group) => {
                        const included = data.features.filter(
                          (f) =>
                            plan.features.includes(f.code) &&
                            modules[f.code]?.group === group,
                        );
                        return included.length ? (
                          <li key={group}>
                            <details className="plan-details">
                              <summary>
                                {group} ({included.length})
                              </summary>
                              {included.map((f) => (
                                <p key={f.code}>
                                  {f.name}
                                  {plan.limits[f.code] !== undefined
                                    ? " · " +
                                      limitLabel(f.code, plan.limits[f.code]!)
                                    : ""}
                                </p>
                              ))}
                            </details>
                          </li>
                        ) : null;
                      })}
                    </ul>
                    {admin ? (
                      can(access, "PLANS_EDIT") ? (
                        <button
                          className="button secondary"
                          onClick={() => setEdit(plan)}
                        >
                          Configurar plano
                        </button>
                      ) : null
                    ) : plan.code === "FREE" ? (
                      <span className="plan-free-note">
                        Disponível sem assinatura
                      </span>
                    ) : (
                      <button
                        className="button primary"
                        disabled={
                          !data.ready ||
                          !guildId ||
                          Boolean(busy) ||
                          !plan.price
                        }
                        onClick={() => {
                          setSelected(plan);
                          setConsent(false);
                        }}
                      >
                        Escolher {plan.name}
                      </button>
                    )}
                  </article>
                );
              })}
          </div>
          {admin &&
            data.plans
              .filter((plan) => plan.code !== "FREE" && !plan.prices.length)
              .map((plan) => (
                <section key={plan.id} className="panel archived-plan">
                  <div>
                    <strong>{plan.name} · Fora de venda</strong>
                    <p>
                      Contratos existentes mantêm os valores e a vigência
                      originais.
                    </p>
                  </div>
                  {can(access, "PLANS_EDIT") && (
                    <button
                      className="button secondary"
                      onClick={() => setEdit(plan)}
                    >
                      Configurar plano
                    </button>
                  )}
                </section>
              ))}
          {stale && (
            <div role="alert" className="billing-warning">
              O plano mudou. Escolha novamente para confirmar os valores e
              recursos atuais.
            </div>
          )}
          {selected?.price && !stale && (
            <section
              className="panel checkout-confirmation"
              aria-label="Confirmação de assinatura"
            >
              <div className="section-heading">
                <h2>Confirme sua assinatura</h2>
                <button
                  className="icon-button"
                  autoFocus
                  aria-label="Fechar confirmação"
                  onClick={() => setSelected(undefined)}
                >
                  <X size={20} />
                </button>
              </div>
              <p>
                <strong>{selected.name}</strong> para {guildName(guildId)} por{" "}
                <strong>
                  {money(selected.price.amountCents)} a cada{" "}
                  {period(selected.price.everyMonths)}
                </strong>
                .
              </p>
              <label className="billing-checkbox">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                <span>
                  Concordo com a cobrança recorrente até o cancelamento. Vou
                  autorizar o pagamento no Mercado Pago.
                </span>
              </label>
              <button
                className="button primary"
                disabled={!consent || Boolean(busy)}
                onClick={() => void subscribe()}
              >
                {busy === "checkout" ? (
                  <LoaderCircle size={17} className="spin" />
                ) : (
                  <CreditCard size={17} />
                )}
                Continuar para Mercado Pago
              </button>
              <p className="billing-note">
                O Premium é liberado após a confirmação do pagamento. O retorno
                do checkout pode levar alguns instantes para aparecer aqui.
              </p>
            </section>
          )}
          <section className="panel billing-records">
            <div className="section-heading">
              <div>
                <h2>
                  {admin
                    ? "Assinaturas dos servidores"
                    : "Assinaturas do servidor"}
                </h2>
                <p>
                  Até 200 registros recentes. Autorização da recorrência e
                  confirmação do pagamento são acompanhadas separadamente.
                </p>
              </div>
            </div>
            {guildSubscriptions.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Servidor e responsável</th>
                      <th>Plano contratado</th>
                      <th>Situação</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guildSubscriptions.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{guildName(row.guildId)}</strong>
                          <small className="billing-cell-note">
                            {row.payer}
                          </small>
                        </td>
                        <td>
                          <strong>{row.planName}</strong>
                          <small className="billing-cell-note">
                            {money(row.amountCents)} / {period(row.everyMonths)}
                          </small>
                        </td>
                        <td>
                          <span
                            className={`status-tag ${row.status === "AUTHORIZED" ? "green" : "neutral"}`}
                          >
                            {states[row.status] ?? row.status}
                          </span>
                          <small className="billing-cell-note">
                            {row.lastSyncedAt
                              ? `Conferido em ${day(row.lastSyncedAt)}`
                              : "Aguardando conciliação"}
                          </small>
                        </td>
                        <td>
                          <div className="billing-row-actions">
                            {row.checkoutUrl && (
                              <a
                                className="button small primary"
                                href={row.checkoutUrl}
                              >
                                Pagar
                              </a>
                            )}
                            {(!admin || can(access, "SUBSCRIPTIONS_CANCEL")) &&
                              row.canCancel &&
                              !["CANCELLED", "FAILED"].includes(row.status) && (
                                <button
                                  className="button small secondary"
                                  disabled={Boolean(busy) || !data.ready}
                                  onClick={() => setCancelId(row.id)}
                                >
                                  Cancelar recorrência
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-inline">
                <CreditCard size={26} />
                <p>
                  Nenhuma assinatura registrada. Os servidores continuam com
                  acesso Free.
                </p>
              </div>
            )}
            {cancelId && (!admin || can(access, "SUBSCRIPTIONS_CANCEL")) && (
              <div
                className="cancel-confirmation"
                role="group"
                aria-label="Confirmar cancelamento"
              >
                <p>
                  Deseja cancelar esta recorrência? As próximas cobranças serão
                  interrompidas. O acesso já pago permanece até o fim do
                  período, salvo reembolso ou contestação.
                </p>
                <div className="billing-actions">
                  <button
                    className="button primary"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      void action(
                        "cancel",
                        async () => {
                          await api(
                            `/billing/subscriptions/${cancelId}/cancel`,
                            "POST",
                          );
                          setCancelId("");
                        },
                        "Cancelamento solicitado e conferido no Mercado Pago.",
                      )
                    }
                  >
                    Confirmar cancelamento
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => setCancelId("")}
                  >
                    Voltar
                  </button>
                </div>
              </div>
            )}
          </section>
          <section className="panel billing-records">
            <div className="section-heading">
              <div>
                <h2>Histórico de cobranças</h2>
                <p>
                  Até 200 faturas recentes, confirmadas diretamente com o
                  provedor.
                </p>
              </div>
            </div>
            {invoices.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Servidor</th>
                      <th>Vencimento</th>
                      <th>Valor</th>
                      <th>Pagamento</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((row) => (
                      <tr key={row.id}>
                        <td>
                          {guildName(row.guildId)}
                          <small className="billing-cell-note">
                            Fatura {row.id}
                          </small>
                        </td>
                        <td>{day(row.dueAt)}</td>
                        <td>{money(row.amountCents)}</td>
                        <td>
                          <span
                            className={`status-tag ${row.status === "approved" ? "green" : "neutral"}`}
                          >
                            {states[row.status] ?? row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-inline">
                <p>
                  Os pagamentos aparecerão aqui assim que forem registrados.
                </p>
              </div>
            )}
          </section>
          {!admin && guildId && entitlement && (
            <div className="billing-actions">
              {formats
                .filter((row) => entitlement.features.includes(row.code))
                .map(({ code, format }) => (
                  <a
                    key={code}
                    className="button secondary"
                    href={`${apiBase}/guilds/${guildId}/activity/export?format=${format}`}
                  >
                    <Download size={17} />
                    Exportar {format.toUpperCase()} (até{" "}
                    {entitlement.limits[code]?.toLocaleString("pt-BR")} eventos)
                  </a>
                ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
