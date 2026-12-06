import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { inside, readJson, writeJson } from "../update-state.mjs";

const valid = (name) => /^[a-zA-Z0-9_-]+$/.test(name);
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
export function migrationInventory(root) {
  const directory = inside(root, "prisma/migrations");
  const result = {};
  for (const name of readdirSync(directory).sort()) {
    const file = inside(root, directory, name),
      stat = lstatSync(file);
    if (stat.isSymbolicLink())
      throw new Error("Link não permitido nas migrações.");
    if (name === "migration_lock.toml" && stat.isFile()) continue;
    if (!valid(name) || !stat.isDirectory())
      throw new Error("Migração inválida no pacote.");
    const sql = inside(root, file, "migration.sql");
    if (lstatSync(sql).isSymbolicLink())
      throw new Error("Link não permitido no SQL.");
    result[name] = digest(sql);
  }
  return result;
}
export function writeMigrationInventory(root) {
  writeJson(
    inside(root, "hosting/discloud/migrations.json"),
    migrationInventory(root),
  );
}
export function reconcileMigrations(root) {
  const expected = readJson(inside(root, "hosting/discloud/migrations.json"));
  if (!expected) return; // Instalações anteriores recebem o inventário no primeiro pacote.
  if (!Object.keys(expected).length)
    throw new Error("Inventário de migrações vazio.");
  const directory = inside(root, "prisma/migrations");
  for (const [name, hash] of Object.entries(expected)) {
    if (!valid(name) || !/^[a-f0-9]{64}$/.test(hash))
      throw new Error("Inventário de migrações inválido.");
    const file = inside(root, directory, name, "migration.sql");
    if (
      !existsSync(file) ||
      lstatSync(file).isSymbolicLink() ||
      digest(file) !== hash
    )
      throw new Error("SQL diferente do pacote aprovado. Banco preservado.");
  }
  let quarantine;
  for (const name of readdirSync(directory)) {
    if (name === "migration_lock.toml" || Object.hasOwn(expected, name))
      continue;
    if (!valid(name)) throw new Error("Arquivo inesperado nas migrações.");
    const source = inside(root, directory, name);
    if (lstatSync(source).isSymbolicLink())
      throw new Error("Link inesperado nas migrações.");
    quarantine ??= inside(root, ".nimbo-stale-migrations", randomUUID());
    mkdirSync(quarantine, { recursive: true, mode: 0o700 });
    // Preserva o código extra sem permitir que Prisma o execute após um rollback.
    renameSync(source, inside(root, quarantine, name));
  }
}
