import nodemailer from "nodemailer";

export interface PortalMailer {
  ready: boolean;
  send(to: string, subject: string, text: string): Promise<void>;
}
export class SmtpMailer implements PortalMailer {
  readonly ready: boolean;
  private transport: ReturnType<typeof nodemailer.createTransport> | undefined;
  private from: string;
  constructor(env = process.env) {
    this.from = env.SMTP_FROM ?? "";
    const host = env.SMTP_HOST ?? "",
      port = Number(env.SMTP_PORT ?? 587);
    this.ready = Boolean(
      host && this.from && Number.isInteger(port) && port > 0 && port <= 65535,
    );
    if (this.ready)
      this.transport = nodemailer.createTransport({
        host,
        port,
        secure: env.SMTP_SECURE === "true" || port === 465,
        requireTLS: !["localhost", "127.0.0.1", "::1"].includes(host),
        ...(env.SMTP_USER
          ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } }
          : {}),
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 10000,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
  }
  async send(to: string, subject: string, text: string) {
    if (!this.transport) throw new Error("SMTP não configurado.");
    await this.transport.sendMail({ from: this.from, to, subject, text });
  }
}
