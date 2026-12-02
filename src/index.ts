import "dotenv/config";
import { createServer } from "node:http";
import { resolve } from "node:path";
import express from "express";
import { createDatabase } from "./database.js";
import { SettingsRepository } from "./settings.js";
import { NimboBot } from "./bot.js";
import { createPortalApp } from "./portal/app.js";

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("PORT deve estar entre 1 e 65535.");
  const development = process.argv.includes("--dev");
  const database = createDatabase();
  await database.$connect();
  await database.user.count();
  await database.webSession.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  const repository = new SettingsRepository(database);
  const bot = new NimboBot(repository);
  const app = createPortalApp({
    database,
    repository,
    bot,
    origin,
    development,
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
  void bot.start().catch((error: unknown) => {
    console.error(
      "[Nimbo] Portal iniciado. Conexão Discord pendente.",
      error instanceof Error ? error.message : "Confira a configuração do bot.",
    );
  });
  let shuttingDown = false;
  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    await bot.stop();
    await closePreview?.();
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    await database.$disconnect();
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void shutdown().catch(() => {
        process.exitCode = 1;
      });
    });
  }
}

void main().catch((error: unknown) => {
  console.error(
    "[Nimbo] Falha ao iniciar o portal.",
    error instanceof Error ? error.message : "Erro desconhecido.",
  );
  process.exitCode = 1;
});
