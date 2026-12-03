import "dotenv/config";
import { fork } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import {
  activeDirectory,
  inside,
  lockPath,
  readJson,
  readJob,
  saveJob,
  terminal,
  recordPid,
} from "./update-state.mjs";

const home = realpathSync(process.cwd());
process.env.NIMBO_HOME = home;
if (!process.env.DATABASE_URL?.startsWith("file:") && process.env.DATABASE_URL)
  throw new Error("O atualizador suporta SQLite nesta versão.");
process.env.DATABASE_URL = `file:${inside(home, process.env.DATABASE_URL?.slice(5) ?? "data/nimbo.db").replaceAll("\\", "/")}`;
if (existsSync(lockPath(home)))
  throw new Error(
    "Existe uma atualização interrompida. Execute npm.cmd run update:recover com o serviço parado.",
  );
let app,
  worker,
  ready,
  ending = false;

function exchange(child, message, expected, timeout = 90000) {
  return new Promise((done, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", failed);
      child.off("error", failed);
    };
    const failed = () => {
      cleanup();
      reject(new Error("A aplicação não concluiu a inicialização."));
    };
    const receive = (value) => {
      if (value?.type === expected) {
        cleanup();
        done(value);
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("A aplicação excedeu o tempo de inicialização."));
    }, timeout);
    child.on("message", receive);
    child.once("exit", failed);
    child.once("error", failed);
    if (message)
      child.send(message, (error) => {
        if (error) failed();
      });
  });
}

async function start(directory, probe = false) {
  if (app) throw new Error("A instância anterior ainda está ativa.");
  const location = inside(home, directory);
  const pkg = readJson(inside(home, location, "package.json"));
  const child = fork(inside(home, location, "dist/index.js"), [], {
    cwd: location,
    windowsHide: true,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: {
      ...process.env,
      NIMBO_MANAGED: "1",
      NIMBO_PROBE: probe ? "1" : "0",
      NIMBO_RELEASE_TAG: `v${pkg.version}`,
      NIMBO_UPDATE_JOB: worker?.jobId ?? "",
    },
  });
  app = child;
  if (worker?.jobId) recordPid(home, worker.jobId, child.pid);
  child.on("message", (message) => {
    if (message?.type === "NIMBO_UPDATE") void requestUpdate(child, message.id);
  });
  child.on("exit", (code) => {
    if (app === child) app = undefined;
    if (!worker && !ending) process.exitCode = code || 0;
  });
  ready = await exchange(child, null, "NIMBO_READY");
}

async function stop() {
  if (!app) return;
  const child = app;
  // Aguarda a saída real. Um timeout nunca autoriza restauração com o processo ainda vivo.
  await exchange(child, { type: "NIMBO_STOP" }, "NIMBO_STOPPED", 90000);
  if (child.exitCode === null && child.signalCode === null)
    await new Promise((done) => child.once("exit", done));
}

async function verify() {
  if (!app || !ready) throw new Error("Aplicação indisponível.");
  const address = ready.address.includes(":")
    ? `[${ready.address}]`
    : ready.address;
  const response = await fetch(`http://${address}:${ready.port}/api/health`, {
    headers: { Host: new URL(ready.origin).host },
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (
    !response.ok ||
    result.status !== "ok" ||
    result.application !== "Nimbo" ||
    result.version !== ready.version
  )
    throw new Error(
      "A nova versão não passou pela verificação de disponibilidade.",
    );
}

async function requestUpdate(child, id) {
  const state = typeof id === "string" && readJob(home, id);
  if (
    worker ||
    ending ||
    !state ||
    state.phase !== "QUEUED" ||
    readJson(lockPath(home))?.id !== id
  ) {
    child.send({ type: "NIMBO_UPDATE_REJECTED", id });
    return;
  }
  state.supervisorPid = process.pid;
  saveJob(home, state);
  worker = fork(resolve(home, "scripts/update-worker.mjs"), [id], {
    cwd: home,
    windowsHide: true,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: process.env,
  });
  worker.jobId = id;
  recordPid(home, id, process.pid);
  recordPid(home, id, child.pid);
  recordPid(home, id, worker.pid);
  worker.on("message", async (message) => {
    const current = worker;
    if (message?.type === "WORKER_READY" && current?.connected) {
      current.send({ type: "RUN" });
      return;
    }
    if (!current || !Number.isSafeInteger(message?.requestId)) return;
    try {
      if (message.type === "STOP") await stop();
      else if (message.type === "START")
        await start(message.directory, message.probe);
      else if (message.type === "VERIFY") await verify();
      else if (message.type === "ACTIVATE")
        await exchange(app, { type: "NIMBO_ACTIVATE" }, "NIMBO_ACTIVE");
      else throw new Error("Operação não permitida.");
      if (current.connected) current.send({ requestId: message.requestId });
    } catch {
      if (current.connected)
        current.send({
          requestId: message.requestId,
          error: "Não foi possível concluir a operação do serviço.",
        });
    }
  });
  const workerFailed = () => {
    const latest = readJob(home, id);
    if (latest && !terminal.has(latest.phase)) {
      latest.phase = "RECOVERY_REQUIRED";
      latest.message =
        "Serviço interrompido. Execute a recuperação pelo terminal com o supervisor parado.";
      saveJob(home, latest);
    }
    worker = undefined;
  };
  worker.once("exit", workerFailed);
  worker.once("error", workerFailed);
  child.send({ type: "NIMBO_UPDATE_ACCEPTED", id });
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    if (worker) {
      console.info(
        "[Nimbo] Aguarde a atualização terminar antes de encerrar o serviço.",
      );
      return;
    }
    ending = true;
    void stop().catch(() => {
      process.exitCode = 1;
    });
  });
const checkOnly = process.argv.includes("--check");
try {
  await start(activeDirectory(home), checkOnly);
  if (checkOnly) {
    await verify();
    ending = true;
    await stop();
  }
} catch (error) {
  ending = true;
  if (app) await stop().catch(() => {});
  throw error;
}
