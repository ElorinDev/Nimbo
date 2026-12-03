import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { create } from "tar";
import {
  digest,
  version,
  repository,
  archiveName,
  manifestName,
} from "./release-source.mjs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
version(pkg.version);
if (process.env.RELEASE_TAG !== `v${pkg.version}`)
  throw new Error("A tag deve coincidir com a versão de package.json.");
mkdirSync("work/release", { recursive: true });
const output = resolve("work/release", archiveName);
await create(
  {
    gzip: true,
    portable: true,
    file: output,
    cwd: process.cwd(),
    strict: true,
  },
  [
    "package.json",
    "package-lock.json",
    "dist",
    "web/dist",
    "assets",
    "prisma",
    "prisma.config.ts",
    "src/config.ts",
    "scripts",
  ],
);
writeFileSync(
  resolve("work/release", manifestName),
  JSON.stringify(
    {
      protocol: 1,
      repository,
      version: pkg.version,
      tag: `v${pkg.version}`,
      commit: process.env.GITHUB_SHA,
      archive: archiveName,
      sha256: digest(readFileSync(output)),
    },
    null,
    2,
  ),
);
