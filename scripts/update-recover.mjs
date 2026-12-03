import "dotenv/config";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { command } from "./update-engine.mjs";
import {
  inside,
  jobDirectory,
  lockPath,
  pointTo,
  readJob,
  readJson,
  releaseLock,
  saveJob,
  processIds,
} from "./update-state.mjs";

const home = process.cwd(),
  lock = readJson(lockPath(home));
if (!lock) {
  console.info("[Nimbo] Nenhuma atualização interrompida.");
  process.exit(0);
}
const state = readJob(home, lock.id);
if (!state)
  throw new Error(
    "Registro de atualização ausente. Preserve work/updates para recuperação manual.",
  );
if (!process.argv.includes("--confirm-stopped"))
  throw new Error(
    "Pare o supervisor e todas as instâncias do Nimbo. Depois execute npm.cmd run update:recover -- --confirm-stopped.",
  );
for (const pid of new Set(
  [...processIds(home, state.id), state.supervisorPid].filter(Boolean),
)) {
  try {
    process.kill(pid, 0);
    throw new Error(
      "Ainda existe um processo da instalação ativo. Pare todas as instâncias antes da recuperação.",
    );
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
if (!state.committed) {
  const databaseFile = inside(
    home,
    process.env.DATABASE_URL?.slice(5) ?? "data/nimbo.db",
  );
  const snapshot = inside(
    home,
    jobDirectory(home, state.id),
    "database.sqlite",
  );
  if (state.migrationStarted) {
    if (!existsSync(snapshot))
      throw new Error(
        "Backup ausente. Não altere o banco; recuperação manual necessária.",
      );
    await command(
      process.execPath,
      [
        resolve(home, "scripts/update-database.mjs"),
        "restore",
        home,
        databaseFile,
        snapshot,
      ],
      home,
    );
  }
  pointTo(home, state.previousId ?? null);
  state.phase = "ROLLED_BACK";
  state.message =
    "Recuperação manual concluída. A versão anterior está selecionada.";
} else {
  state.phase = "FAILED";
  state.message =
    "Instalação preservada após interrupção. Reinicie para concluir a ativação. O banco não foi restaurado.";
}
state.events.push({
  phase: state.phase,
  message: state.message,
  at: new Date().toISOString(),
});
saveJob(home, state);
releaseLock(home, state.id);
console.info("[Nimbo] Recuperação concluída. Execute npm.cmd start.");
