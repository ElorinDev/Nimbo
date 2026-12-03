import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { extract } from "tar";
import {
  archiveName,
  digest,
  downloadAsset,
  newer,
  pinnedRelease,
  repository,
} from "./release-source.mjs";
import {
  activeDirectory,
  inside,
  jobDirectory,
  pointTo,
  readJob,
  readJson,
  releaseLock,
  saveJob,
  recordPid,
} from "./update-state.mjs";

export function command(program, args, cwd, env = process.env, onSpawn) {
  return new Promise((done, reject) => {
    const child = spawn(program, args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: "inherit",
    });
    let registrationError;
    try {
      if (child.pid) onSpawn?.(child.pid);
    } catch (error) {
      registrationError = error;
    }
    child.once("error", () =>
      reject(new Error("Não foi possível iniciar a etapa da instalação.")),
    );
    child.once("exit", (code) =>
      registrationError
        ? reject(registrationError)
        : code === 0
          ? done()
          : reject(new Error("Uma etapa da instalação terminou com erro.")),
    );
  });
}

export async function extractPackage(file, target) {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  let total = 0,
    count = 0;
  const seen = new Set();
  const allowed = new Set([
    "package.json",
    "package-lock.json",
    "dist",
    "web",
    "assets",
    "prisma",
    "prisma.config.ts",
    "src",
    "scripts",
  ]);
  await extract({
    file,
    cwd: target,
    strict: true,
    preservePaths: false,
    filter(path, entry) {
      const name = path.replace(/\/$/, "");
      if (
        !["File", "Directory"].includes(entry.type) ||
        !name ||
        name.includes("\\") ||
        name.includes(":") ||
        name
          .split("/")
          .some(
            (part) =>
              !part || part === "." || part === ".." || part.startsWith(".env"),
          ) ||
        !allowed.has(name.split("/")[0]) ||
        seen.has(name.toLowerCase()) ||
        name.length > 500
      )
        throw new Error("O pacote contém um arquivo não permitido.");
      seen.add(name.toLowerCase());
      inside(target, name);
      total += entry.size;
      count++;
      if (total > 200 * 1024 * 1024 || count > 20000)
        throw new Error("Pacote excede os limites da instalação.");
      return true;
    },
  });
  for (const path of [
    "dist/index.js",
    "web/dist/index.html",
    "package-lock.json",
    "prisma.config.ts",
  ]) {
    if (!existsSync(inside(target, path)))
      throw new Error("Pacote incompleto.");
  }
}

export async function preparePackage(home, state, target, fetcher = fetch) {
  const release = await pinnedRelease(state.release.id, fetcher);
  if (
    release.tag !== state.release.tag ||
    JSON.stringify(release.archive) !== JSON.stringify(state.release.archive) ||
    JSON.stringify(release.manifest) !== JSON.stringify(state.release.manifest)
  )
    throw new Error("A publicação foi alterada. Verifique a versão novamente.");
  const manifest = JSON.parse(
    (await downloadAsset(release.manifest, 64000, fetcher)).toString("utf8"),
  );
  if (
    manifest.protocol !== 1 ||
    manifest.repository !== repository ||
    manifest.tag !== release.tag ||
    manifest.archive !== archiveName ||
    manifest.sha256 !== release.archive.sha256 ||
    !newer(manifest.version, state.previousVersion) ||
    release.tag !== `v${manifest.version}` ||
    !/^[a-f0-9]{40,64}$/.test(manifest.commit ?? "")
  )
    throw new Error("A publicação não é compatível com este atualizador.");
  const bytes = await downloadAsset(release.archive, 50 * 1024 * 1024, fetcher);
  if (digest(bytes) !== manifest.sha256)
    throw new Error("Pacote diferente do manifesto.");
  const archive = inside(home, jobDirectory(home, state.id), archiveName);
  writeFileSync(archive, bytes, { flag: "wx", mode: 0o600 });
  await extractPackage(archive, target);
  const pkg = readJson(inside(home, target, "package.json"));
  if (
    pkg?.name !== "nimbo" ||
    pkg.version !== manifest.version ||
    pkg.nimbo?.updaterProtocol !== 1
  )
    throw new Error("O pacote não corresponde à versão publicada.");
}

export async function executeUpdate(home, id, lifecycle, overrides = {}) {
  const state = readJob(home, id);
  if (!state || state.phase !== "QUEUED")
    throw new Error("Solicitação de atualização inválida.");
  const target = inside(home, "work", "updates", "releases", id);
  const previous = activeDirectory(home);
  const previousId =
    readJson(inside(home, "work", "updates", "current.json"))?.id ?? null;
  const snapshot = inside(home, jobDirectory(home, id), "database.sqlite");
  const databaseFile = inside(
    home,
    process.env.DATABASE_URL?.slice(5) ?? "data/nimbo.db",
  );
  const npm =
    overrides.npm ??
    ((directory, args) => {
      if (!process.env.npm_execpath || !existsSync(process.env.npm_execpath))
        throw new Error("Inicie o serviço usando npm.cmd start.");
      return command(
        process.execPath,
        [process.env.npm_execpath, ...args],
        directory,
        process.env,
        (pid) => recordPid(home, id, pid),
      );
    });
  const database =
    overrides.database ??
    ((operation) =>
      command(
        process.execPath,
        [
          resolve(home, "scripts/update-database.mjs"),
          operation,
          home,
          databaseFile,
          snapshot,
        ],
        home,
        process.env,
        (pid) => recordPid(home, id, pid),
      ));
  let stopped = false,
    migrationStarted = false;
  const phase = (name, message) => {
    state.phase = name;
    state.message = message;
    state.events.push({ phase: name, message, at: new Date().toISOString() });
    saveJob(home, state);
  };
  try {
    state.previousId = previousId;
    phase("PREPARING", "Baixando e verificando a versão publicada.");
    await (overrides.prepare ?? preparePackage)(home, state, target);
    phase("INSTALLING", "Preparando as dependências da nova versão.");
    await npm(target, ["ci", "--include=dev", "--no-audit", "--no-fund"]);
    phase(
      "STOPPING",
      "Aguardando as operações em andamento e pausando o Nimbo.",
    );
    await lifecycle.stop();
    stopped = true;
    phase("BACKUP", "Criando um backup consistente do banco de dados.");
    await database("backup");
    phase("MIGRATING", "Aplicando as migrações da nova versão.");
    migrationStarted = true;
    state.migrationStarted = true;
    saveJob(home, state);
    await npm(target, ["run", "db:deploy"]);
    pointTo(home, id);
    phase(
      "VERIFYING",
      "Verificando o portal e o banco antes de liberar o acesso.",
    );
    await lifecycle.start(target, true);
    await lifecycle.verify();
    // A partir deste ponto podem existir novas gravações. Nunca restaurar o banco automaticamente.
    state.committed = true;
    phase("ACTIVATING", "Liberando o portal e reconectando o bot ao Discord.");
    await lifecycle.activate();
    phase(
      "COMPLETE",
      "Atualização concluída. Todos os servidores utilizam a nova versão.",
    );
    releaseLock(home, id);
  } catch (error) {
    console.error(
      "[Nimbo] Etapa do atualizador interrompida:",
      error instanceof Error ? error.message : "Falha na instalação.",
    );
    if (lifecycle.connected && !lifecycle.connected()) {
      phase(
        "RECOVERY_REQUIRED",
        "O supervisor foi interrompido. Pare os processos da instalação antes de executar a recuperação pelo terminal.",
      );
    } else if (state.committed) {
      phase(
        "FAILED",
        "A versão foi instalada. Reinicie o serviço para concluir a ativação; o banco foi preservado.",
      );
      releaseLock(home, id);
    } else if (!stopped) {
      phase(
        "FAILED",
        "A preparação falhou. A versão anterior permanece selecionada. Consulte o terminal do serviço.",
      );
      releaseLock(home, id);
    } else {
      try {
        phase(
          "RESTORING",
          "Retomando a versão anterior antes de reabrir o acesso.",
        );
        await lifecycle.stop();
        if (migrationStarted) await database("restore");
        pointTo(home, previousId);
        await lifecycle.start(previous, true);
        await lifecycle.verify();
        await lifecycle.activate();
        phase(
          "ROLLED_BACK",
          "A instalação falhou e a versão anterior foi retomada. O backup foi preservado.",
        );
        releaseLock(home, id);
      } catch {
        phase(
          "RECOVERY_REQUIRED",
          "Recuperação pelo terminal necessária. Preserve a pasta work/updates e consulte as instruções de recuperação.",
        );
      }
    }
  }
  return state;
}
