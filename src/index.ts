import "dotenv/config";
import { createServer } from "node:http";
import { resolve } from "node:path";
import express from "express";
import { createDatabase } from "./database.js";
import { SettingsRepository } from "./settings.js";
import { NimboBot } from "./bot.js";
import { createPortalApp } from "./portal/app.js";
import { BillingService } from "./billing/service.js";
import { MercadoPagoGateway } from "./billing/gateway.js";
import { existsSync } from "node:fs";
import { lockPath, readJson } from "../scripts/update-state.mjs";

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("PORT deve estar entre 1 e 65535.");
  const development = process.argv.includes("--dev");
  const home = process.env.NIMBO_HOME ?? process.cwd();
  if (
    existsSync(lockPath(home)) &&
    !(
      process.env.NIMBO_MANAGED === "1" &&
      process.env.NIMBO_PROBE === "1" &&
      readJson(lockPath(home))?.id === process.env.NIMBO_UPDATE_JOB
    )
  )
    throw new Error(
      "Existe uma atualização em andamento ou interrompida. Use o serviço de atualização e consulte work/updates.",
    );
  let maintenance = process.env.NIMBO_PROBE === "1";
  const database = createDatabase();
  await database.$connect();
  await database.user.count();
  // A sondagem do atualizador precisa comparar até as sessões expiradas.
  const pruneSessions = () =>
    database.webSession.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
  if (!maintenance) await pruneSessions();
  const repository = new SettingsRepository(database);
  const bot = new NimboBot(repository);
  const billing = new BillingService(database, new MercadoPagoGateway(origin));
  const app = createPortalApp({
    database,
    repository,
    bot,
    origin,
    development,
    billing,
    maintenance: () => maintenance,
  });
  const server = createServer(app);
  app.use("/assets", express.static(resolve("assets")));
  let closePreview: (() => Promise<void>) | undefined;
  if (development) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: resolve("web/vite.config.ts"),
      server: { middlewareMode: true, hmr: { server } },
      appType: "spa",
    });
    app.use(vite.middlewares);
    closePreview = () => vite.close();
  } else {
    app.use(express.static(resolve("web/dist")));
    app.get(/.*/, (_request, response) =>
      response.sendFile(resolve("web/dist/index.html")),
    );
  }
  try {
    await new Promise<void>((ready, reject) => {
      server.once("error", reject);
      server.listen(port, host, ready);
    });
  } catch (error) {
    await closePreview?.();
    await database.$disconnect();
    throw error;
  }
  console.info(`[Nimbo] Portal disponível em ${origin}`);
  function startBot() {
    void bot.start().catch((error: unknown) => {
      console.error(
        "[Nimbo] Portal iniciado. Conexão Discord pendente.",
        error instanceof Error
          ? error.message
          : "Confira a configuração do bot.",
      );
    });
  }
  let shuttingDown = false;
  let shutdownTask: Promise<void> | undefined;
  let pollRunning: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = false;
  function activate() {
    if (active) return;
    active = true;
    if (maintenance)
      void pruneSessions().catch(() =>
        console.warn("[Nimbo] Limpeza de sessões pendente."),
      );
    maintenance = false;
    startBot();
    timer = setInterval(() => {
      if (!pollRunning)
        pollRunning = billing
          .poll()
          .catch(() =>
            console.error("[Nimbo] Conciliação de cobranças pendente."),
          )
          .finally(() => {
            pollRunning = undefined;
          });
    }, 60000);
    timer.unref();
  }
  function shutdown(): Promise<void> {
    if (!shutdownTask)
      shutdownTask = (async () => {
        shuttingDown = true;
        maintenance = true;
        clearInterval(timer);
        const closing = new Promise<void>((done) => server.close(() => done()));
        await bot.stop();
        await pollRunning;
        await app.locals.drainMail();
        await closePreview?.();
        await closing;
        await database.$disconnect();
      })();
    return shutdownTask;
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void shutdown().catch(() => {
        process.exitCode = 1;
      });
    });
  }
  if (process.env.NIMBO_MANAGED === "1" && process.send) {
    process.once("disconnect", () => {
      void shutdown().catch(() => {
        process.exitCode = 1;
      });
    });
    process.on("message", (message: unknown) => {
      if (!message || typeof message !== "object" || !("type" in message))
        return;
      if (message.type === "NIMBO_ACTIVATE" && !shuttingDown) {
        activate();
        process.send?.({ type: "NIMBO_ACTIVE" });
      }
      if (message.type === "NIMBO_STOP")
        void shutdown()
          .then(() => {
            process.send?.({ type: "NIMBO_STOPPED" }, () => {
              if (process.connected) process.disconnect?.();
            });
          })
          .catch(() => {
            process.exitCode = 1;
            if (process.connected) process.disconnect?.();
          });
    });
    const address = server.address();
    if (address && typeof address !== "string")
      process.send({
        type: "NIMBO_READY",
        origin,
        port: address.port,
        version: process.env.NIMBO_RELEASE_TAG,
        address:
          address.address === "0.0.0.0"
            ? "127.0.0.1"
            : address.address === "::"
              ? "::1"
              : address.address,
      });
  }
  if (!maintenance) activate();
}

void main().catch((error: unknown) => {
  console.error(
    "[Nimbo] Falha ao iniciar o portal.",
    error instanceof Error ? error.message : "Erro desconhecido.",
  );
  process.exitCode = 1;
});
