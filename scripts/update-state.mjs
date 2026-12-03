import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

export const terminal = new Set([
  "COMPLETE",
  "ROLLED_BACK",
  "FAILED",
  "RECOVERY_REQUIRED",
]);
export function inside(root, ...parts) {
  const base = realpathSync(root),
    target = resolve(base, ...parts);
  const check = (p) => {
    const rel = relative(base, p);
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      throw new Error("Caminho fora da instalação do Nimbo.");
  };
  check(target);
  let ancestor = target;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  check(realpathSync(ancestor));
  return target;
}
export function readJson(path, fallback = null) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8"));
}
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2), {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(temporary, path);
}
export const stateDirectory = (home) => inside(home, "work", "updates");
export const lockPath = (home) =>
  inside(home, "work", "updates", "active.lock");
export function jobDirectory(home, id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Atualização inválida.");
  return inside(home, "work", "updates", "jobs", id);
}
export const readJob = (home, id) =>
  readJson(inside(home, jobDirectory(home, id), "status.json"));
export function saveJob(home, state) {
  state.updatedAt = new Date().toISOString();
  writeJson(inside(home, jobDirectory(home, state.id), "status.json"), state);
}
export function recordPid(home, id, pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("PID inválido.");
  const path = inside(home, jobDirectory(home, id), "processes.json");
  writeJson(path, [...new Set([...readJson(path, []), pid])]);
}
export function processIds(home, id) {
  return readJson(inside(home, jobDirectory(home, id), "processes.json"), []);
}
export function history(home) {
  const directory = inside(home, "work", "updates", "jobs");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((id) => /^[a-f0-9-]{36}$/.test(id))
    .map((id) => readJob(home, id))
    .filter(Boolean)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 20);
}
export function releaseLock(home, id) {
  const path = lockPath(home);
  if (readJson(path)?.id === id) unlinkSync(path);
}
export function activeDirectory(home) {
  const active = readJson(inside(home, "work", "updates", "current.json"));
  return active ? inside(home, "work", "updates", "releases", active.id) : home;
}
export function pointTo(home, id) {
  const path = inside(home, "work", "updates", "current.json");
  if (id) {
    jobDirectory(home, id);
    writeJson(path, { id });
  } else if (existsSync(path)) unlinkSync(path);
}
