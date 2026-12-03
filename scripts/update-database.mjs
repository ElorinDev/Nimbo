// Processo curto: descarrega a biblioteca nativa antes de trocar a aplicação no Windows.
import Database from "better-sqlite3";
import { existsSync, copyFileSync, renameSync, constants } from "node:fs";
import { inside } from "./update-state.mjs";
import { randomUUID } from "node:crypto";
const [operation, home, source, destination] = process.argv.slice(2);
const databaseFile = inside(home, source),
  snapshot = inside(home, destination);
if (operation === "backup") {
  const db = new Database(databaseFile, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    await db.backup(snapshot);
  } finally {
    db.close();
  }
} else if (operation === "restore") {
  const db = new Database(snapshot, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok")
      throw new Error("Backup inválido.");
  } finally {
    db.close();
  }
  const failed = `${snapshot}.failed-${randomUUID()}`;
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const file = inside(home, databaseFile + suffix);
    if (existsSync(file)) renameSync(file, inside(home, `${failed}${suffix}`));
  }
  copyFileSync(snapshot, databaseFile, constants.COPYFILE_EXCL);
} else throw new Error("Operação de banco inválida.");
