import { existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { inside, readJson, writeJson } from "../update-state.mjs";

export function runtimeDirectory(root, id) {
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw new Error("Identificador de preparação inválido.");
  return inside(root, ".nimbo-runtime", id);
}
const activationPath = (root) =>
  inside(root, ".nimbo-runtime", "activation.json");
export function activateDependencies(root, state) {
  if (!state.runtime?.changed) return;
  const directory = runtimeDirectory(root, state.id),
    next = inside(root, directory, "node_modules"),
    current = inside(root, "node_modules"),
    previous = inside(root, directory, "previous-node_modules");
  if (!existsSync(next) || existsSync(previous))
    throw new Error("Dependências preparadas incompatíveis.");
  writeJson(activationPath(root), {
    id: state.id,
    fromVersion: state.previousVersion.slice(1),
    toVersion: state.release.tag.slice(1),
  });
  if (existsSync(current)) renameSync(current, previous);
  try {
    renameSync(next, current);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, current);
    throw error;
  }
}
export function restoreDependencies(root, state) {
  if (!state.runtime?.changed) return;
  const directory = runtimeDirectory(root, state.id),
    previous = inside(root, directory, "previous-node_modules"),
    current = inside(root, "node_modules");
  if (existsSync(previous)) {
    if (existsSync(current))
      renameSync(
        current,
        inside(root, directory, "failed-node_modules-" + randomUUID()),
      );
    renameSync(previous, current);
  }
}
export function finishDependencies(root, state) {
  if (readJson(activationPath(root))?.id === state.id)
    unlinkSync(activationPath(root));
}
// Somente módulos nativos do Node: executado antes de importar dependências do app.
export function repairDependencies(root) {
  const active = readJson(activationPath(root));
  if (!active) return;
  const directory = runtimeDirectory(root, active.id),
    current = inside(root, "node_modules");
  const pkg = readJson(inside(root, "package.json"));
  if (pkg.version === active.fromVersion) {
    restoreDependencies(root, { id: active.id, runtime: { changed: true } });
    if (!existsSync(current))
      throw new Error(
        "Dependências anteriores ausentes. Preserve o banco e a preparação.",
      );
    finishDependencies(root, { id: active.id });
  } else if (pkg.version === active.toVersion) {
    const next = inside(root, directory, "node_modules");
    if (!existsSync(current) && existsSync(next)) renameSync(next, current);
    if (!existsSync(current))
      throw new Error(
        "Dependências da nova versão ausentes. Banco preservado.",
      );
  } else
    throw new Error(
      "A versão do código não corresponde à preparação das dependências.",
    );
}
