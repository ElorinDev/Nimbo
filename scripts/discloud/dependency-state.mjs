import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { inside, readJson, writeJson } from "../update-state.mjs";

export function runtimeDirectory(root, id) {
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw new Error("Identificador de preparação inválido.");
  const dir = inside(root, ".nimbo-runtime", id);
  for (const path of [inside(root, ".nimbo-runtime"), dir])
    if (existsSync(path) && !lstatSync(path).isDirectory())
      throw new Error("Diretório de preparação inválido.");
  return dir;
}
const activationPath = (root) =>
  inside(root, ".nimbo-runtime", "activation.json");

function directory(path) {
  if (!lstatSync(path).isDirectory())
    throw new Error("Diretório de dependências inválido.");
  return path;
}

// Não seguir links do npm (.bin). Caminhos relativos, conteúdo e permissões de
// execução precisam sobreviver à troca, inclusive durante o rollback.
function signature(root) {
  const hash = createHash("sha256");
  function scan(folder, prefix) {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name),
        relative = prefix + name;
      const stat = lstatSync(path);
      let value;
      if (stat.isSymbolicLink()) value = ["link", readlinkSync(path)];
      else if (stat.isFile())
        value = [
          "file",
          stat.mode & 0o111,
          createHash("sha256").update(readFileSync(path)).digest("hex"),
        ];
      else if (stat.isDirectory()) value = ["directory"];
      else throw new Error("Entrada inesperada nas dependências.");
      hash.update(JSON.stringify([relative, ...value]) + "\n");
      if (stat.isDirectory()) scan(path, relative + "/");
    }
  }
  scan(directory(root), "");
  return hash.digest("hex");
}

function preserve(root, current, previous, stage, move, copy) {
  try {
    move(current, previous);
    return;
  } catch (e) {
    if (e.code !== "EXDEV") throw e;
  }
  // OverlayFS pode recusar a renomeação do diretório herdado da imagem.
  // Uma cópia interrompida nunca pode aparecer como dependências recuperáveis.
  const temp = inside(stage, "copy-" + randomUUID());
  const expected = signature(current);
  copy(current, temp, {
    recursive: true,
    verbatimSymlinks: true,
    dereference: false,
    force: false,
    errorOnExist: true,
  });
  if (signature(temp) !== expected)
    throw new Error("Cópia de dependências divergente. Originais preservados.");
  writeJson(inside(stage, "verified-copy.json"), { sha256: expected });
  renameSync(temp, previous);
  rmSync(directory(inside(root, "node_modules")), { recursive: true });
}

export function activateDependencies(
  root,
  state,
  { move = renameSync, copy = cpSync } = {},
) {
  if (!state.runtime?.changed) return;
  const stage = runtimeDirectory(root, state.id),
    next = directory(inside(stage, "node_modules")),
    current = inside(root, "node_modules"),
    previous = inside(stage, "previous-node_modules");
  if (existsSync(previous) || existsSync(activationPath(root)))
    throw new Error("Dependências preparadas incompatíveis.");
  writeJson(activationPath(root), {
    id: state.id,
    fromVersion: state.previousVersion.slice(1),
    toVersion: state.release.tag.slice(1),
  });
  if (existsSync(current))
    preserve(root, directory(current), previous, stage, move, copy);
  try {
    renameSync(next, current);
  } catch (error) {
    if (existsSync(previous) && !existsSync(current))
      renameSync(previous, current);
    throw error;
  }
}

export function restoreDependencies(root, state, move = renameSync) {
  if (!state.runtime?.changed) return;
  const stage = runtimeDirectory(root, state.id),
    previous = inside(root, stage, "previous-node_modules"),
    current = inside(root, "node_modules");
  if (!existsSync(previous)) return;
  directory(previous);
  const proof = readJson(inside(stage, "verified-copy.json"));
  if (proof && signature(previous) !== proof.sha256)
    throw new Error(
      "Dependências preservadas divergentes. Recuperação interrompida.",
    );
  if (existsSync(current)) {
    directory(current);
    try {
      move(current, inside(stage, "failed-node_modules-" + randomUUID()));
    } catch (e) {
      // Interrupção após promover a cópia, antes de retirar a camada antiga.
      if (
        e.code !== "EXDEV" ||
        !proof ||
        !existsSync(inside(stage, "node_modules"))
      )
        throw e;
      rmSync(directory(inside(root, "node_modules")), { recursive: true });
    }
  }
  renameSync(previous, current);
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
