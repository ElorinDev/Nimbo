import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { inside, readJson } from "../update-state.mjs";
import { runtimeDirectory } from "./dependency-state.mjs";

export function dependencySignature(file) {
  const lock = JSON.parse(readFileSync(file, "utf8"));
  if (lock.lockfileVersion !== 3 || !lock.packages?.[""])
    throw new Error("Lock de dependências incompatível.");
  const root = lock.packages[""];
  const resolved = Object.fromEntries(
    Object.entries(lock.packages)
      .filter(([key]) => key)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return createHash("sha256")
    .update(
      JSON.stringify({
        dependencies: root.dependencies,
        devDependencies: root.devDependencies,
        optionalDependencies: root.optionalDependencies,
        resolved,
      }),
    )
    .digest("hex");
}
function compatible(pkg) {
  const min = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(pkg.engines?.node || "");
  if (!min)
    throw new Error(
      "A exigência de Node da versão precisa ser revisada antes de atualizar.",
    );
  const current = process.versions.node.split(".").map(Number),
    required = min.slice(1).map(Number);
  for (let i = 0; i < 3; i++) {
    if (current[i] > required[i]) return;
    if (current[i] < required[i])
      throw new Error(
        "A versão requer uma imagem com Node mais recente. A versão atual foi preservada.",
      );
  }
}
export function npmCommand(directory, env) {
  const npm =
    process.env.npm_execpath ||
    resolve(
      dirname(process.execPath),
      "../lib/node_modules/npm/bin/npm-cli.js",
    );
  if (!existsSync(npm))
    throw new Error(
      "npm não está disponível na imagem para preparar a atualização.",
    );
  return new Promise((done, reject) => {
    const child = spawn(
      process.execPath,
      [npm, "ci", "--include=dev", "--no-audit", "--no-fund"],
      {
        cwd: directory,
        env,
        windowsHide: true,
        shell: false,
        stdio: "inherit",
      },
    );
    child.once("error", () =>
      reject(new Error("Não foi possível preparar as dependências.")),
    );
    child.once("exit", (code) =>
      code === 0
        ? done()
        : reject(
            new Error(
              "A preparação das dependências falhou. A versão em uso foi preservada.",
            ),
          ),
    );
  });
}
export async function prepareDependencies(
  root,
  home,
  target,
  id,
  run = npmCommand,
) {
  compatible(readJson(inside(home, target, "package.json")));
  if (
    dependencySignature(inside(root, "package-lock.json")) ===
    dependencySignature(inside(home, target, "package-lock.json"))
  )
    return { changed: false };
  const staging = runtimeDirectory(root, id);
  mkdirSync(inside(root, ".nimbo-runtime"), { recursive: true, mode: 0o700 });
  mkdirSync(staging, { mode: 0o700 });
  cpSync(inside(home, target), staging, {
    recursive: true,
    filter: (file) =>
      !file
        .split(/[\\/]/)
        .some(
          (part) =>
            part === "node_modules" ||
            part === ".git" ||
            (part.startsWith(".env") && part !== ".env.example"),
        ),
  });
  const env = {
    ...process.env,
    DATABASE_URL:
      "file:" + inside(root, staging, "build.sqlite").replaceAll("\\", "/"),
  };
  for (const key of Object.keys(env))
    if (/TOKEN|PASSWORD|SECRET|ENCRYPTION_KEY|^NIMBO_/i.test(key))
      delete env[key];
  await run(staging, env);
  if (!existsSync(inside(root, staging, "node_modules")))
    throw new Error("Dependências preparadas ausentes.");
  return { changed: true };
}
