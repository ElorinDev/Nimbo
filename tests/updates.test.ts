import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { create } from "tar";
import {
  digest,
  describeRelease,
  downloadAsset,
  newer,
} from "../scripts/release-source.mjs";
import {
  executeUpdate,
  extractPackage,
  preparePackage,
} from "../scripts/update-engine.mjs";
import {
  activeDirectory,
  inside,
  jobDirectory,
  lockPath,
  pointTo,
  readJob,
  readJson,
  saveJob,
  writeJson,
  recordPid,
} from "../scripts/update-state.mjs";
import { createDatabase } from "../src/database.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import { UpdateService } from "../src/portal/updates.js";
import type { PortalUpdates, UpdateStatus } from "../src/portal/updates.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const root = mkdtempSync(join(work, "updates-tests-"));
const Database = createRequire(import.meta.url)("better-sqlite3");
const release = {
  id: 71,
  tag: "v0.4.0",
  name: "Nimbo 0.4.0",
  notes: "Novidades verificadas.",
  publishedAt: "2026-12-03T12:00:00Z",
  url: "https://github.com/ElorinDev/Nimbo/releases/tag/v0.4.0",
  archive: { id: 72, sha256: "a".repeat(64) },
  manifest: { id: 73, sha256: "b".repeat(64) },
};

test("compara versões numericamente e aceita somente publicações estáveis com digest", () => {
  assert.equal(newer("v0.10.0", "v0.9.0"), true);
  assert.equal(newer("1.0.0", "v1.0.0"), false);
  assert.equal(newer("0.9.0", "1.0.0"), false);
  assert.throws(() => newer("v1.0.0-beta", "1.0.0"));
  const raw = {
    id: 71,
    tag_name: release.tag,
    assets: [
      { id: 72, name: "nimbo.tar.gz", digest: "sha256:" + "a".repeat(64) },
      {
        id: 73,
        name: "nimbo-release.json",
        digest: "sha256:" + "b".repeat(64),
      },
    ],
  };
  assert.equal(describeRelease(raw)?.id, 71);
  assert.equal(describeRelease({ ...raw, prerelease: true }), null);
  assert.equal(describeRelease({ ...raw, draft: true }), null);
  assert.equal(describeRelease({ ...raw, assets: [] }), null);
});

test("confere o download e não encaminha credenciais nos redirecionamentos", async () => {
  const previous = process.env.NIMBO_GITHUB_TOKEN;
  process.env.NIMBO_GITHUB_TOKEN = "token-exclusivo-da-fixture";
  try {
    let count = 0;
    const bytes = Buffer.from("pacote de teste");
    const result = await downloadAsset(
      { id: 1, sha256: digest(bytes) },
      100,
      async (url, options) => {
        count++;
        if (count === 1) {
          assert.ok(options.headers.Authorization);
          return new Response(null, {
            status: 302,
            headers: {
              location: "https://release-assets.githubusercontent.com/test",
            },
          });
        }
        assert.equal(options.headers.Authorization, undefined);
        return new Response(bytes);
      },
    );
    assert.deepEqual(result, bytes);
    await assert.rejects(
      downloadAsset(
        { id: 1, sha256: "f".repeat(64) },
        100,
        async () => new Response(bytes),
      ),
      /integridade/,
    );
    await assert.rejects(
      downloadAsset(
        { id: 1, sha256: digest(bytes) },
        2,
        async () => new Response(bytes),
      ),
      /tamanho/,
    );
    await assert.rejects(
      downloadAsset(
        { id: 1, sha256: digest(bytes) },
        100,
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://example.com/package" },
          }),
      ),
      /Origem/,
    );
  } finally {
    previous === undefined
      ? delete process.env.NIMBO_GITHUB_TOKEN
      : (process.env.NIMBO_GITHUB_TOKEN = previous);
  }
});

test("consulta de versões usa cache e indisponibilidade não fabrica atualização", async () => {
  let requests = 0;
  const service = new UpdateService(root, async () => {
    requests++;
    return release;
  });
  Object.defineProperty(service, "installed", { value: "v0.3.0" });
  assert.equal((await service.status()).available, true);
  await Promise.all([service.status(), service.status()]);
  assert.equal(requests, 1);
  await service.status(true);
  assert.equal(requests, 2);
  const failing = new UpdateService(root, async () => {
    throw new Error("offline");
  });
  const status = await failing.status();
  assert.equal(status.available, false);
  assert.ok(status.checkError);
  await assert.rejects(
    service.apply(71, { id: "admin", name: "Admin" }),
    /versão compilada/,
  );
});

test("consulta automática descobre uma versão publicada após o login sem verificação manual", async () => {
  let clock = Date.now(),
    published = false,
    requests = 0;
  const service = new UpdateService(
    root,
    async () => {
      requests++;
      return published ? release : null;
    },
    () => clock,
  );
  Object.defineProperty(service, "installed", { value: "v0.3.0" });
  assert.equal((await service.status(true)).available, false);
  published = true;
  clock += 119999;
  assert.equal((await service.status()).available, false);
  assert.equal(requests, 1);
  clock++;
  const discovered = await service.status();
  assert.equal(discovered.available, true);
  assert.equal(discovered.latest?.tag, release.tag);
  assert.equal(requests, 2);
  assert.equal(discovered.checkedAt, new Date(clock).toISOString());
});

test("consultas automáticas simultâneas compartilham a verificação e preservam o aviso durante falhas", async () => {
  let clock = Date.now(),
    fail = false,
    requests = 0,
    complete: () => void = () => {};
  const service = new UpdateService(
    root,
    async () => {
      requests++;
      await new Promise<void>((done) => {
        complete = done;
      });
      if (fail) throw new Error("Fonte temporariamente indisponível");
      return release;
    },
    () => clock,
  );
  Object.defineProperty(service, "installed", { value: "v0.3.0" });
  const first = Promise.all([
    service.status(),
    service.status(),
    service.status(),
  ]);
  assert.equal(requests, 1);
  complete();
  assert.ok((await first).every((item) => item.available));
  clock += 120000;
  fail = true;
  const retry = Promise.all([service.status(), service.status()]);
  assert.equal(requests, 2);
  complete();
  const failures = await retry;
  assert.ok(
    failures.every(
      (item) =>
        item.available && item.latest?.tag === release.tag && item.checkError,
    ),
  );
  await service.status();
  assert.equal(requests, 2);
  clock += 120000;
  fail = false;
  const recovered = service.status();
  complete();
  assert.equal((await recovered).checkError, null);
  assert.equal(requests, 3);
});

test("extração rejeita configuração privada e caminhos fora da instalação", async () => {
  const source = mkdtempSync(join(root, "package-"));
  writeFileSync(join(source, ".env"), "segredo de fixture");
  const archive = join(root, "private.tar.gz");
  await create({ file: archive, cwd: source, gzip: true }, [".env"]);
  await assert.rejects(
    extractPackage(archive, join(root, "extracted")),
    /não permitido/,
  );
  assert.throws(() => inside(root, "..", "outside"), /fora/);
});

test("preparação confere publicação, manifesto e versão do pacote usando a API oficial", async () => {
  const home = mkdtempSync(join(root, "manifest-")),
    id = randomUUID();
  const source = join(home, "source");
  mkdirSync(join(source, "dist"), { recursive: true });
  mkdirSync(join(source, "web/dist"), { recursive: true });
  writeJson(join(source, "package.json"), {
    name: "nimbo",
    version: "0.4.0",
    nimbo: { updaterProtocol: 1 },
  });
  writeJson(join(source, "package-lock.json"), {});
  for (const path of [
    "dist/index.js",
    "web/dist/index.html",
    "prisma.config.ts",
  ])
    writeFileSync(join(source, path), "fixture");
  const file = join(home, "release.tar.gz");
  await create({ cwd: source, file, gzip: true }, [
    "package.json",
    "package-lock.json",
    "dist",
    "web",
    "prisma.config.ts",
  ]);
  const archive = readFileSync(file);
  const manifest = Buffer.from(
    JSON.stringify({
      protocol: 1,
      repository: "ElorinDev/Nimbo",
      version: "0.4.0",
      tag: "v0.4.0",
      commit: "a".repeat(40),
      archive: "nimbo.tar.gz",
      sha256: digest(archive),
    }),
  );
  const pinned = {
    ...release,
    archive: { id: 72, sha256: digest(archive) },
    manifest: { id: 73, sha256: digest(manifest) },
  };
  const fetcher = async (url) => {
    assert.ok(
      String(url).startsWith("https://api.github.com/repos/ElorinDev/Nimbo/"),
    );
    if (String(url).endsWith("/releases/71"))
      return Response.json({
        id: 71,
        tag_name: pinned.tag,
        assets: [
          {
            id: 72,
            name: "nimbo.tar.gz",
            digest: `sha256:${pinned.archive.sha256}`,
          },
          {
            id: 73,
            name: "nimbo-release.json",
            digest: `sha256:${pinned.manifest.sha256}`,
          },
        ],
      });
    return new Response(
      String(url).endsWith("/assets/72") ? archive : manifest,
    );
  };
  mkdirSync(jobDirectory(home, id), { recursive: true });
  await preparePackage(
    home,
    { id, release: pinned, previousVersion: "v0.3.0" },
    join(home, "installed"),
    fetcher,
  );
  assert.equal(readJson(join(home, "installed/package.json")).version, "0.4.0");
  await assert.rejects(
    preparePackage(
      home,
      { id, release: { ...pinned, tag: "v0.5.0" }, previousVersion: "v0.3.0" },
      join(home, "changed"),
      fetcher,
    ),
    /alterada/,
  );
});

test("a reserva de atualização impede solicitações simultâneas e exige confirmação do supervisor", async () => {
  const home = mkdtempSync(join(root, "reservation-"));
  const service = new UpdateService(home, async () => release);
  Object.defineProperty(service, "installed", { value: "v0.3.0" });
  Object.defineProperty(service, "managed", { value: true });
  const send = process.send;
  process.send = ((message) => {
    setImmediate(() =>
      process.emit("message", {
        type: "NIMBO_UPDATE_ACCEPTED",
        id: message.id,
      }),
    );
    return true;
  }) as typeof process.send;
  try {
    const results = await Promise.allSettled([
      service.apply(71, { id: "admin", name: "Admin" }),
      service.apply(71, { id: "admin", name: "Admin" }),
    ]);
    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      results.filter((result) => result.status === "rejected").length,
      1,
    );
    assert.equal((await service.status()).busy, true);
  } finally {
    process.send = send;
  }
});

function engineFixture() {
  const home = mkdtempSync(join(root, "engine-")),
    id = randomUUID();
  mkdirSync(jobDirectory(home, id), { recursive: true });
  writeJson(lockPath(home), { id });
  writeFileSync(join(home, ".env"), "preservar=sim");
  const db = new Database(join(home, "database.sqlite"));
  db.exec(
    "CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO records(value) VALUES ('original');",
  );
  db.close();
  const state = {
    id,
    release,
    previousVersion: "v0.3.0",
    requestedBy: { id: "admin", name: "Admin" },
    phase: "QUEUED",
    message: "queued",
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    committed: false,
    events: [],
  };
  saveJob(home, state);
  const order: string[] = [];
  const lifecycle = {
    stop: async () => {
      order.push("stop");
    },
    start: async (directory: string) => {
      order.push(directory === home ? "start:old" : "start:new");
    },
    verify: async () => {
      order.push("verify");
    },
    activate: async () => {
      order.push("activate");
    },
  };
  const prepare = async (_home, _state, target) => {
    mkdirSync(target, { recursive: true });
    order.push("prepare");
  };
  const npm = async (_directory, args) => {
    order.push(args[0] === "ci" ? "install" : "migrate");
  };
  const database = async (operation) => {
    order.push(operation);
    execFileSync(
      process.execPath,
      [
        "scripts/update-database.mjs",
        operation,
        home,
        join(home, "database.sqlite"),
        join(jobDirectory(home, id), "database.sqlite"),
      ],
      { cwd: process.cwd(), stdio: "pipe" },
    );
  };
  return { home, id, order, lifecycle, prepare, npm, database };
}
async function runFixture(fixture, overrides = {}) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${join(fixture.home, "database.sqlite")}`;
  try {
    return await executeUpdate(fixture.home, fixture.id, fixture.lifecycle, {
      prepare: fixture.prepare,
      npm: fixture.npm,
      database: fixture.database,
      ...overrides,
    });
  } finally {
    previous === undefined
      ? delete process.env.DATABASE_URL
      : (process.env.DATABASE_URL = previous);
  }
}
test("instala versão isolada, faz backup real e só ativa depois da verificação", async () => {
  const fixture = engineFixture();
  const result = await runFixture(fixture);
  assert.equal(result.phase, "COMPLETE");
  assert.deepEqual(fixture.order, [
    "prepare",
    "install",
    "stop",
    "backup",
    "migrate",
    "start:new",
    "verify",
    "activate",
  ]);
  assert.equal(
    readFileSync(join(fixture.home, ".env"), "utf8"),
    "preservar=sim",
  );
  assert.equal(existsSync(lockPath(fixture.home)), false);
  assert.equal(
    activeDirectory(fixture.home),
    join(fixture.home, "work/updates/releases", fixture.id),
  );
});
test("falha na preparação preserva aplicação e banco ativos", async () => {
  const fixture = engineFixture();
  const result = await runFixture(fixture, {
    prepare: async () => {
      throw new Error("pacote inválido");
    },
  });
  assert.equal(result.phase, "FAILED");
  assert.deepEqual(fixture.order, []);
  assert.equal(activeDirectory(fixture.home), fixture.home);
});
test("migração com falha restaura backup antes de reabrir a versão anterior", async () => {
  const fixture = engineFixture();
  const result = await runFixture(fixture, {
    npm: async (_dir, args) => {
      if (args[0] === "run") {
        const db = new Database(join(fixture.home, "database.sqlite"));
        db.exec("DELETE FROM records");
        db.close();
        throw new Error("migração com falha");
      }
    },
  });
  assert.equal(result.phase, "ROLLED_BACK");
  const db = new Database(join(fixture.home, "database.sqlite"));
  assert.equal(db.prepare("SELECT value FROM records").get().value, "original");
  db.close();
  assert.ok(
    fixture.order.indexOf("restore") < fixture.order.indexOf("start:old"),
  );
});
test("falha após ativação não restaura banco nem desfaz versão selecionada", async () => {
  const fixture = engineFixture();
  fixture.lifecycle.activate = async () => {
    throw new Error("ativação interrompida");
  };
  const result = await runFixture(fixture);
  assert.equal(result.phase, "FAILED");
  assert.equal(result.committed, true);
  assert.ok(!fixture.order.includes("restore"));
  assert.notEqual(activeDirectory(fixture.home), fixture.home);
});
test("não restaura banco se a parada da instância de teste não for confirmada", async () => {
  const fixture = engineFixture();
  let stops = 0;
  fixture.lifecycle.stop = async () => {
    if (++stops > 1) throw new Error("processo ainda vivo");
  };
  fixture.lifecycle.verify = async () => {
    throw new Error("health falhou");
  };
  assert.equal((await runFixture(fixture)).phase, "RECOVERY_REQUIRED");
  assert.equal(existsSync(lockPath(fixture.home)), true);
  assert.ok(!fixture.order.includes("restore"));
});

test("perda do supervisor conserva a trava e exige recuperação", async () => {
  const fixture = engineFixture();
  fixture.lifecycle.connected = () => false;
  const result = await runFixture(fixture, {
    prepare: async () => {
      throw new Error("conexão interrompida");
    },
  });
  assert.equal(result.phase, "RECOVERY_REQUIRED");
  assert.equal(existsSync(lockPath(fixture.home)), true);
});

test("recuperação pelo terminal recusa processos vivos e restaura backup após a parada", async () => {
  const fixture = engineFixture();
  mkdirSync(join(fixture.home, "scripts"));
  for (const file of [
    "update-recover.mjs",
    "update-state.mjs",
    "update-engine.mjs",
    "update-database.mjs",
    "release-source.mjs",
  ])
    copyFileSync(resolve("scripts", file), join(fixture.home, "scripts", file));
  await fixture.database("backup");
  const state = readJob(fixture.home, fixture.id);
  state.migrationStarted = true;
  state.phase = "RECOVERY_REQUIRED";
  saveJob(fixture.home, state);
  const db = new Database(join(fixture.home, "database.sqlite"));
  db.exec("DELETE FROM records");
  db.close();
  recordPid(fixture.home, fixture.id, process.pid);
  const recover = () =>
    execFileSync(
      process.execPath,
      [join(fixture.home, "scripts/update-recover.mjs"), "--confirm-stopped"],
      {
        cwd: fixture.home,
        env: {
          ...process.env,
          DATABASE_URL: `file:${join(fixture.home, "database.sqlite")}`,
        },
        stdio: "pipe",
        timeout: 15000,
      },
    );
  assert.throws(recover, /processo da instalação ativo/);
  assert.equal(existsSync(lockPath(fixture.home)), true);
  writeJson(join(jobDirectory(fixture.home, fixture.id), "processes.json"), []);
  recover();
  const restored = new Database(join(fixture.home, "database.sqlite"));
  assert.equal(
    restored.prepare("SELECT value FROM records").get().value,
    "original",
  );
  restored.close();
  assert.equal(existsSync(lockPath(fixture.home)), false);
});

test("supervisor inicia, verifica e encerra um processo real sem deixar a instância aberta", () => {
  const home = mkdtempSync(join(root, "supervisor-"));
  mkdirSync(join(home, "scripts"));
  mkdirSync(join(home, "dist"));
  for (const file of ["nimbo-service.mjs", "update-state.mjs"])
    copyFileSync(resolve("scripts", file), join(home, "scripts", file));
  writeJson(join(home, "package.json"), {
    name: "nimbo",
    version: "1.0.0",
    type: "module",
  });
  writeFileSync(
    join(home, "dist/index.js"),
    `
    import { createServer } from 'node:http';
    import { writeFileSync } from 'node:fs';
    const version = process.env.NIMBO_RELEASE_TAG;
    const server = createServer((req,res) => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ status:'ok', application:'Nimbo', version })); });
    server.listen(0,'127.0.0.1',() => { const port=server.address().port; process.send({ type:'NIMBO_READY', port, address:'127.0.0.1', origin:'http://localhost:'+port, version }); });
    process.on('message',message => { if(message.type==='NIMBO_STOP') server.close(() => { writeFileSync('stopped.txt','ok'); process.send({type:'NIMBO_STOPPED'},()=>process.disconnect()); }); });
  `,
  );
  execFileSync(
    process.execPath,
    [join(home, "scripts/nimbo-service.mjs"), "--check"],
    {
      cwd: home,
      env: { ...process.env, DATABASE_URL: "file:./data/nimbo.db" },
      stdio: "pipe",
      timeout: 15000,
    },
  );
  assert.equal(readFileSync(join(home, "stopped.txt"), "utf8"), "ok");
});

const dbDirectory = join(root, "portal");
mkdirSync(dbDirectory);
const url = `file:${join(dbDirectory, "portal.db").replaceAll("\\", "/")}`;
const database = createDatabase(url),
  server = createServer();
let origin = "",
  adminCookie = "",
  clientCookie = "",
  requests = 0;
let maintenance = false;
const status: UpdateStatus = {
  installed: "v0.3.0",
  latest: release,
  available: true,
  managed: true,
  busy: false,
  checkedAt: new Date().toISOString(),
  checkError: null,
  history: [],
};
const updates: PortalUpdates = {
  status: async () => {
    requests++;
    return status;
  },
  apply: async (id, user) => ({
    id: randomUUID(),
    release: { id, tag: release.tag },
    requestedBy: user,
    phase: "QUEUED",
    message: "Atualização solicitada",
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    committed: false,
    events: [],
  }),
};
async function request(
  path,
  method = "GET",
  body = undefined,
  cookie = "",
  requestOrigin = origin,
) {
  const response = await fetch(`${origin}/api${path}`, {
    method,
    headers: {
      Origin: requestOrigin,
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "",
  };
}
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  const bot = {
    status: () => ({
      configured: false,
      online: false,
      name: null,
      latency: null,
      uptimeSeconds: 0,
      prefixCommandsEnabled: true,
      inviteUrl: null,
    }),
    guilds: () => [],
  };
  server.on(
    "request",
    createPortalApp({
      database,
      repository: new SettingsRepository(database),
      bot,
      origin,
      development: false,
      updates,
      maintenance: () => maintenance,
    }),
  );
  const password = "Temporary updater test 2026";
  adminCookie = (
    await request("/admin/auth/setup", "POST", {
      name: "Admin QA",
      email: "admin@nimbo.test",
      password,
    })
  ).cookie;
  await request(
    "/admin/clients",
    "POST",
    { name: "Cliente QA", email: "client@nimbo.test", password, guildIds: [] },
    adminCookie,
  );
  clientCookie = (
    await request("/client/auth/login", "POST", {
      email: "client@nimbo.test",
      password,
    })
  ).cookie;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(root.startsWith(work + sep));
  rmSync(root, { recursive: true, force: true });
});
test("somente administradores consultam versões; clientes não acionam a fonte", async () => {
  const before = requests;
  assert.equal((await request("/admin/updates")).status, 401);
  assert.equal(
    (await request("/client/updates", "GET", undefined, clientCookie)).status,
    403,
  );
  assert.equal(requests, before);
  const response = await request(
    "/admin/updates",
    "GET",
    undefined,
    adminCookie,
  );
  assert.equal(response.status, 200);
  assert.equal(response.data.latest.tag, release.tag);
});
test("instalação exige origem, versão e consentimento e registra o administrador", async () => {
  assert.equal(
    (
      await request(
        "/admin/updates/apply",
        "POST",
        { releaseId: 71, confirm: true },
        adminCookie,
        "https://example.com",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/admin/updates/apply",
        "POST",
        { releaseId: 71 },
        adminCookie,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "/admin/updates/apply",
        "POST",
        { releaseId: "../other", confirm: true },
        adminCookie,
      )
    ).status,
    400,
  );
  const response = await request(
    "/admin/updates/apply",
    "POST",
    { releaseId: 71, confirm: true },
    adminCookie,
  );
  assert.equal(response.status, 202);
  assert.equal(response.data.job.requestedBy.name, "Admin QA");
  assert.equal(
    await database.auditEvent.count({ where: { action: "UPDATE_REQUESTED" } }),
    1,
  );
});

test("manutenção permite acompanhamento mas bloqueia gravações e webhooks", async () => {
  maintenance = true;
  try {
    assert.equal(
      (await request("/admin/updates", "GET", undefined, adminCookie)).status,
      200,
    );
    assert.equal((await request("/health")).status, 200);
    assert.equal(
      (await request("/admin/overview", "GET", undefined, adminCookie)).status,
      503,
    );
    assert.equal(
      (await request("/webhooks/mercado-pago", "POST", {})).status,
      503,
    );
  } finally {
    maintenance = false;
  }
});
