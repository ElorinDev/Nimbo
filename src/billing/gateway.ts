import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../portal/auth.js";

export interface RemoteSubscription {
  id: string;
  external_reference: string;
  status: string;
  last_modified: string;
  init_point?: string;
  auto_recurring: {
    transaction_amount: number;
    currency_id: string;
    frequency: number;
    frequency_type: string;
  };
}
export interface RemoteInvoice {
  id: string | number;
  preapproval_id: string;
  currency_id: string;
  transaction_amount: number | string;
  debit_date: string;
  last_modified: string;
  payment?: { id?: string | number; status?: string };
}
export interface RemotePayment {
  id: string | number;
  status: string;
  currency_id: string;
  transaction_amount: number;
  transaction_amount_refunded?: number;
  date_last_updated: string;
}
export interface PaymentGateway {
  ready: boolean;
  missing: string[];
  create(input: {
    reference: string;
    reason: string;
    email: string;
    amountCents: number;
    everyMonths: number;
  }): Promise<RemoteSubscription>;
  subscription(id: string): Promise<RemoteSubscription>;
  find(reference: string): Promise<RemoteSubscription | null>;
  invoices(id: string): Promise<RemoteInvoice[]>;
  invoice(id: string): Promise<RemoteInvoice>;
  payment(id: string): Promise<RemotePayment>;
  cancel(id: string): Promise<void>;
}

export class GatewayError extends HttpError {
  constructor(public readonly definitive: boolean) {
    super(
      502,
      definitive
        ? "O Mercado Pago recusou a solicitação. Confira o valor mínimo, o email e as credenciais da integração."
        : "A confirmação do Mercado Pago está pendente. Use Atualizar cobrança antes de tentar novamente.",
    );
  }
}

export function safeCheckoutUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "www.mercadopago.com.br" &&
      !url.username &&
      !url.password &&
      !url.port
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function verifyWebhook(
  secret: string,
  id: string,
  requestId: string,
  signature: string,
): boolean {
  const fields = Object.fromEntries(
    signature.split(",").map((part) => part.trim().split("=")),
  );
  if (
    !secret ||
    !requestId ||
    requestId.length > 200 ||
    !/^\d{10,16}$/u.test(fields.ts ?? "") ||
    !/^[a-f0-9]{64}$/u.test(fields.v1 ?? "")
  )
    return false;
  const expected = createHmac("sha256", secret)
    .update(`id:${id.toLowerCase()};request-id:${requestId};ts:${fields.ts};`)
    .digest();
  return timingSafeEqual(expected, Buffer.from(fields.v1!, "hex"));
}

export class MercadoPagoGateway implements PaymentGateway {
  readonly missing: string[];
  readonly ready: boolean;
  constructor(
    private readonly origin: string,
    private readonly token = process.env.MERCADO_PAGO_ACCESS_TOKEN ?? "",
    webhookSecret = process.env.MERCADO_PAGO_WEBHOOK_SECRET ?? "",
  ) {
    this.missing = [
      !token && "MERCADO_PAGO_ACCESS_TOKEN",
      !webhookSecret && "MERCADO_PAGO_WEBHOOK_SECRET",
      !origin.startsWith("https://") && "PUBLIC_ORIGIN com HTTPS público",
    ].filter((value): value is string => Boolean(value));
    this.ready = this.missing.length === 0;
  }
  private async call<T>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    if (!this.ready)
      throw new HttpError(
        503,
        "A cobrança ainda não foi configurada pela administração.",
      );
    let response: globalThis.Response;
    try {
      response = await fetch(`https://api.mercadopago.com${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new GatewayError(false);
    }
    if (!response.ok)
      throw new GatewayError(
        response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429,
      );
    try {
      return (await response.json()) as T;
    } catch {
      throw new GatewayError(false);
    }
  }
  create(input: {
    reference: string;
    reason: string;
    email: string;
    amountCents: number;
    everyMonths: number;
  }) {
    return this.call<RemoteSubscription>("/preapproval", "POST", {
      reason: input.reason,
      external_reference: input.reference,
      payer_email: input.email,
      auto_recurring: {
        frequency: input.everyMonths,
        frequency_type: "months",
        transaction_amount: input.amountCents / 100,
        currency_id: "BRL",
      },
      back_url: `${this.origin}/clientes#billing`,
      status: "pending",
    });
  }
  subscription(id: string) {
    return this.call<RemoteSubscription>(
      `/preapproval/${encodeURIComponent(id)}`,
    );
  }
  async find(reference: string) {
    const data = await this.call<{ results: RemoteSubscription[] }>(
      `/preapproval/search?external_reference=${encodeURIComponent(reference)}`,
    );
    const matching = data.results.filter(
      (row) => row.external_reference === reference,
    );
    if (matching.length > 1)
      throw new HttpError(
        502,
        "Existem assinaturas duplicadas no provedor. Contate a administração.",
      );
    return matching[0] ?? null;
  }
  async invoices(id: string) {
    const rows: RemoteInvoice[] = [];
    for (let offset = 0; offset < 10000; offset += 100) {
      const data = await this.call<{
        results: RemoteInvoice[];
        paging: { total: number };
      }>(
        `/authorized_payments/search?preapproval_id=${encodeURIComponent(id)}&limit=100&offset=${offset}`,
      );
      rows.push(...data.results);
      if (rows.length >= data.paging.total || !data.results.length) return rows;
    }
    throw new HttpError(
      502,
      "A conciliação excedeu o limite de faturas. Contate a administração.",
    );
  }
  invoice(id: string) {
    return this.call<RemoteInvoice>(
      `/authorized_payments/${encodeURIComponent(id)}`,
    );
  }
  payment(id: string) {
    return this.call<RemotePayment>(`/v1/payments/${encodeURIComponent(id)}`);
  }
  async cancel(id: string) {
    await this.call(`/preapproval/${encodeURIComponent(id)}`, "PUT", {
      status: "cancelled",
    });
  }
}
