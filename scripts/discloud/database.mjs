import Database from "better-sqlite3";
import { copyFileSync, existsSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { inside } from "../../scripts/update-state.mjs";

export async function backupDatabase(home, snapshot) {
  const source = inside(home, "data", "nimbo.db"),
    target = inside(home, snapshot);
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
}
export function restoreDatabase(home, snapshot) {
  const source = inside(home, snapshot),
    target = inside(home, "data", "nimbo.db");
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok")
      throw new Error("Backup inválido; banco atual preservado.");
  } finally {
    db.close();
  }
  const suffix = `.before-restore-${randomUUID()}`;
  for (const extension of ["", "-wal", "-shm", "-journal"]) {
    const file = inside(home, target + extension);
    if (existsSync(file))
      renameSync(file, inside(home, source + suffix + extension));
  }
  copyFileSync(source, target);
}
