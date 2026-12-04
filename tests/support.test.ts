import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { after, before, test } from "node:test";
import { createDatabase } from "../src/database.js";
import { databaseUrl } from "../src/config.js";
import { SettingsRepository } from "../src/settings.js";
import { createPortalApp } from "../src/portal/app.js";
import { newSession } from "../src/portal/auth.js";

const work = resolve("work");
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, "support-test-")),
  url = databaseUrl(`file:${join(directory, "support.db")}`),
  database = createDatabase(url),
  server = createServer();
let origin = "";
const guild = "111111111111111111",
  otherGuild = "222222222222222222";
const accounts: Record<string, { id: string; cookie: string }> = {};
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  who = "admin",
  requestOrigin?: string,
) {
  const result = await fetch(
    `${origin}/api/${who.startsWith("client") ? "client" : "admin"}${path}`,
    {
      method,
      headers: {
        Cookie: accounts[who]?.cookie ?? "",
        Origin: requestOrigin ?? origin,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  return { status: result.status, data: await result.json() };
}
async function fixture(client = "client", assignee?: string) {
  return database.supportTicket.create({
    data: {
      clientId: accounts[client]!.id,
      guildId: guild,
      subject: "Dúvida sobre o Nimbo",
      categoryCode: "QUESTION",
      ...(assignee
        ? { assigneeId: accounts[assignee]!.id, statusCode: "IN_PROGRESS" }
        : {}),
      messages: {
        create: {
          authorId: accounts[client]!.id,
          body: "Mensagem inicial do cliente",
        },
      },
    },
  });
}
async function version(id: number) {
  return (await database.supportTicket.findUniqueOrThrow({ where: { id } }))
    .version;
}
before(async () => {
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  const repository = new SettingsRepository(database);
  await repository.get(guild);
  await repository.get(otherGuild);
  await database.guildProfile.create({
    data: { guildId: guild, name: "Aurora" },
  });
  await database.adminRole.create({
    data: {
      id: "support-reader",
      name: "Leitor de atendimento",
      description: "Consulta",
      permissions: { create: { permissionCode: "SUPPORT_VIEW" } },
    },
  });
  for (const [key, role] of Object.entries({
    admin: "administrador",
    manager: "gerencia",
    support: "suporte",
    second: "suporte",
    finance: "financeiro",
    auditor: "auditor",
    reader: "support-reader",
    client: null,
    clientTwo: null,
  })) {
    const session = newSession();
    const user = await database.user.create({
      data: {
        name: `Pessoa ${key}`,
        email: `${key.toLowerCase()}@nimbo.test`,
        role: key.startsWith("client") ? "CLIENT" : "ADMIN",
        adminRoleId: role,
        sessions: {
          create: { tokenHash: session.hash, expiresAt: session.expiresAt },
        },
        ...(key.startsWith("client")
          ? { assignments: { create: { guildId: guild } } }
          : {}),
      },
    });
    accounts[key] = {
      id: user.id,
      cookie: `nimbo_${user.role === "ADMIN" ? "admin" : "client"}_session=${session.token}`,
    };
  }
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
  server.on(
    "request",
    createPortalApp({
      database,
      repository,
      origin,
      development: false,
      bot: {
        status: () => ({
          online: false,
          configured: false,
          name: "Teste",
          latency: null,
          uptimeSeconds: 0,
          prefixCommandsEnabled: true,
          inviteUrl: null,
        }),
        guilds: () => [],
      },
      mailer: { ready: false, async send() {} },
    }),
  );
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  await database.$disconnect();
  assert.ok(directory.startsWith(work + sep));
  rmSync(directory, { recursive: true, force: true });
});
test("cliente abre chamado com servidor autorizado ou assunto geral; a API fixa autoria e situação", async () => {
  const created = await request(
    "/support",
    "POST",
    {
      subject: "Meu Premium não ativou",
      categoryCode: "BILLING",
      guildId: guild,
      message: "Gostaria de verificar o pagamento.",
    },
    "client",
  );
  assert.equal(created.status, 201);
  const row = await database.supportTicket.findUniqueOrThrow({
    where: { id: created.data.id },
    include: { messages: true },
  });
  assert.equal(row.clientId, accounts.client!.id);
  assert.equal(row.statusCode, "OPEN");
  assert.equal(row.assigneeId, null);
  assert.equal(row.version, 1);
  assert.equal(row.messages[0]!.authorId, accounts.client!.id);
  assert.equal(row.messages[0]!.kind, "PUBLIC");
  assert.equal(
    (
      await request(
        "/support",
        "POST",
        {
          subject: "Dúvida de acesso",
          categoryCode: "QUESTION",
          message: "Como acessar minha conta?",
        },
        "client",
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await request(
        "/support",
        "POST",
        {
          subject: "Servidor de outra conta",
          categoryCode: "TECHNICAL",
          guildId: otherGuild,
          message: "Sem acesso",
        },
        "client",
      )
    ).status,
    403,
  );
  for (const fields of [
    { clientId: accounts.clientTwo!.id },
    { assigneeId: accounts.admin!.id },
    { kind: "INTERNAL" },
  ])
    assert.equal(
      (
        await request(
          "/support",
          "POST",
          {
            subject: "Tentativa de forjar",
            categoryCode: "OTHER",
            message: "Mensagem",
            ...fields,
          },
          "client",
        )
      ).status,
      400,
    );
  assert.equal(
    (
      await request(
        "/support",
        "POST",
        { subject: "Curto", categoryCode: "INVALID", message: "Mensagem" },
        "client",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/support", "POST", {
        subject: "Teste pela equipe",
        categoryCode: "OTHER",
        message: "Mensagem",
      })
    ).status,
    403,
  );
});
test("clientes do mesmo servidor não acessam chamados, mensagens, filtros ou anotações uns dos outros", async () => {
  const first = await fixture(),
    second = await fixture("clientTwo");
  await database.supportMessage.create({
    data: {
      ticketId: first.id,
      authorId: accounts.admin!.id,
      kind: "INTERNAL",
      body: "Nota confidencial da equipe",
    },
  });
  const detail = await request(
    `/support/${first.id}`,
    "GET",
    undefined,
    "client",
  );
  assert.equal(detail.status, 200);
  assert.equal(detail.data.messages.length, 1);
  assert.equal(JSON.stringify(detail.data).includes("confidencial"), false);
  const list = await request(
    `/support?q=%23${second.id}&assignee=${accounts.admin!.id}`,
    "GET",
    undefined,
    "client",
  );
  assert.equal(list.data.total, 0);
  assert.deepEqual(list.data.agents, []);
  for (const [path, method, body] of [
    [`/support/${first.id}`, "GET", undefined],
    [`/support/${first.id}/messages`, "GET", undefined],
    [
      `/support/${first.id}/messages`,
      "POST",
      { version: 1, body: "Invadindo" },
    ],
    [`/support/${first.id}`, "PATCH", { version: 1, statusCode: "RESOLVED" }],
  ] as const)
    assert.equal((await request(path, method, body, "clientTwo")).status, 404);
  assert.equal(
    (
      await request(
        `/support/${first.id}/notes`,
        "POST",
        { version: 1, body: "Forjada" },
        "client",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/support/${first.id}/messages`,
        "POST",
        { version: 1, body: "Forjada", kind: "INTERNAL" },
        "client",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        `/support/${first.id}`,
        "PATCH",
        { version: 1, assigneeId: accounts.client!.id },
        "client",
      )
    ).status,
    403,
  );
});
test("dois atendentes não assumem o mesmo chamado e Suporte só atende o próprio responsável", async () => {
  const ticket = await fixture();
  const results = await Promise.all([
    request(`/support/${ticket.id}/claim`, "POST", { version: 1 }, "support"),
    request(`/support/${ticket.id}/claim`, "POST", { version: 1 }, "second"),
  ]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 1);
  const row = await database.supportTicket.findUniqueOrThrow({
    where: { id: ticket.id },
  });
  assert.equal(row.statusCode, "IN_PROGRESS");
  assert.equal(row.version, 2);
  const winner = row.assigneeId === accounts.support!.id ? "support" : "second",
    loser = winner === "support" ? "second" : "support";
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 2, body: "Resposta de outro atendente" },
        loser,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 2, statusCode: "RESOLVED" },
        loser,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 2, assigneeId: null },
        winner,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 2, body: "Vamos verificar seu caso." },
        winner,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await database.supportTicket.findUniqueOrThrow({
        where: { id: ticket.id },
      })
    ).statusCode,
    "WAITING_CUSTOMER",
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 3, body: "Obrigado, segue o detalhe." },
        "client",
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await database.supportTicket.findUniqueOrThrow({
        where: { id: ticket.id },
      })
    ).statusCode,
    "IN_PROGRESS",
  );
});
test("anotações internas ficam só na equipe e não copiam conteúdo para a atividade", async () => {
  const ticket = await fixture("client", "support");
  const note = "Conferência interna com dado restrito de teste";
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/notes`,
        "POST",
        { version: 1, body: note },
        "support",
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await request(`/support/${ticket.id}`, "GET", undefined, "support")
    ).data.messages.some((item) => item.body === note),
    true,
  );
  assert.equal(
    (
      await request(`/support/${ticket.id}`, "GET", undefined, "reader")
    ).data.messages.some((item) => item.body === note),
    true,
  );
  for (const path of [
    `/support/${ticket.id}`,
    `/support/${ticket.id}/messages?before=999999`,
  ]) {
    const result = await request(path, "GET", undefined, "client");
    assert.equal(JSON.stringify(result.data).includes(note), false);
    assert.ok(result.data.messages.every((item) => item.kind === "PUBLIC"));
  }
  const events = await database.auditEvent.findMany({
    where: { action: { startsWith: "SUPPORT_" } },
  });
  assert.ok(events.length > 0);
  assert.equal(JSON.stringify(events).includes(note), false);
  assert.ok(events.every((event) => event.guildId === null));
});
test("Gerência distribui para atendentes habilitados e bloqueia clientes, cargos sem resposta e suspensos", async () => {
  const ticket = await fixture();
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 1, assigneeId: accounts.second!.id },
        "manager",
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await database.supportTicket.findUniqueOrThrow({
        where: { id: ticket.id },
      })
    ).assigneeId,
    accounts.second!.id,
  );
  for (const key of ["client", "reader", "finance"])
    assert.equal(
      (
        await request(
          `/support/${ticket.id}`,
          "PATCH",
          { version: 2, assigneeId: accounts[key]!.id },
          "manager",
        )
      ).status,
      400,
    );
  await database.user.update({
    where: { id: accounts.second!.id },
    data: { active: false },
  });
  try {
    assert.equal(
      (await request(`/support/${ticket.id}`, "GET", undefined, "manager")).data
        .ticket.assignee.available,
      false,
    );
    assert.equal(
      (await request("/support", "GET", undefined, "manager")).data.agents.some(
        (agent) => agent.id === accounts.second!.id,
      ),
      false,
    );
    assert.equal(
      (
        await request(
          `/support/${ticket.id}`,
          "PATCH",
          { version: 2, assigneeId: accounts.second!.id },
          "manager",
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await request(
          `/support/${ticket.id}`,
          "PATCH",
          { version: 2, assigneeId: accounts.support!.id },
          "manager",
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await request(
          `/support/${ticket.id}/messages`,
          "POST",
          { version: 3, body: "Acompanhamento gerencial" },
          "manager",
        )
      ).status,
      201,
    );
  } finally {
    await database.user.update({
      where: { id: accounts.second!.id },
      data: { active: true },
    });
  }
});
test("primeira resposta gerencial em chamado sem responsável registra quem assumiu", async () => {
  const ticket = await fixture();
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 1, body: "Vou acompanhar seu atendimento." },
        "manager",
      )
    ).status,
    201,
  );
  const saved = await database.supportTicket.findUniqueOrThrow({
    where: { id: ticket.id },
  });
  assert.equal(saved.assigneeId, accounts.manager!.id);
  assert.equal(saved.statusCode, "WAITING_CUSTOMER");
});

test("permissões são revistas em cada operação e a consulta não libera respostas nem redistribuição", async () => {
  const ticket = await fixture();
  for (const who of ["finance", "auditor", "visitor"]) {
    const expected = who === "visitor" ? 401 : 403;
    assert.equal(
      (await request("/support", "GET", undefined, who)).status,
      expected,
    );
    assert.equal(
      (await request(`/support/${ticket.id}`, "GET", undefined, who)).status,
      expected,
    );
  }
  for (const [suffix, method, body] of [
    ["/claim", "POST", { version: 1 }],
    ["/messages", "POST", { version: 1, body: "Bloqueada" }],
    ["/notes", "POST", { version: 1, body: "Bloqueada" }],
    ["", "PATCH", { version: 1, statusCode: "RESOLVED" }],
  ] as const)
    assert.equal(
      (await request(`/support/${ticket.id}${suffix}`, method, body, "reader"))
        .status,
      403,
    );
  await database.adminRolePermission.delete({
    where: {
      roleId_permissionCode: {
        roleId: "support-reader",
        permissionCode: "SUPPORT_VIEW",
      },
    },
  });
  assert.equal(
    (await request(`/support/${ticket.id}`, "GET", undefined, "reader")).status,
    403,
  );
  await database.adminRolePermission.create({
    data: { roleId: "support-reader", permissionCode: "SUPPORT_VIEW" },
  });
});
test("mensagens simultâneas e versões antigas não causam duplicação nem gravação parcial", async () => {
  const ticket = await fixture("client", "support");
  const results = await Promise.all([
    request(
      `/support/${ticket.id}/messages`,
      "POST",
      { version: 1, body: "Primeira" },
      "support",
    ),
    request(
      `/support/${ticket.id}/messages`,
      "POST",
      { version: 1, body: "Segunda" },
      "support",
    ),
  ]);
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 1);
  assert.equal(
    await database.supportMessage.count({ where: { ticketId: ticket.id } }),
    2,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/notes`,
        "POST",
        { version: 1, body: "Não pode ser gravada" },
        "support",
      )
    ).status,
    409,
  );
  assert.equal(
    await database.supportMessage.count({ where: { ticketId: ticket.id } }),
    2,
  );
  assert.equal(await version(ticket.id), 2);
});
test("cliente resolve e reabre a própria conversa sem perder o histórico", async () => {
  const ticket = await fixture("client", "support");
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 1, statusCode: "WAITING_CUSTOMER" },
        "client",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 1, statusCode: "RESOLVED" },
        "client",
      )
    ).status,
    200,
  );
  assert.ok(
    (
      await database.supportTicket.findUniqueOrThrow({
        where: { id: ticket.id },
      })
    ).resolvedAt,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 2, body: "Reabrir primeiro" },
        "client",
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}`,
        "PATCH",
        { version: 2, statusCode: "OPEN" },
        "client",
      )
    ).status,
    200,
  );
  const row = await database.supportTicket.findUniqueOrThrow({
    where: { id: ticket.id },
  });
  assert.equal(row.resolvedAt, null);
  assert.equal(row.assigneeId, accounts.support!.id);
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 3, body: "Ainda preciso de ajuda" },
        "client",
      )
    ).status,
    201,
  );
  assert.equal(
    await database.supportMessage.count({ where: { ticketId: ticket.id } }),
    2,
  );
});
test("histórico e lista têm paginação completa, filtros e contagens com escopo por cliente", async () => {
  const ticket = await fixture("clientTwo", "support");
  await database.supportMessage.createMany({
    data: Array.from({ length: 65 }, (_, i) => ({
      ticketId: ticket.id,
      authorId: accounts.support!.id,
      kind: i % 2 === 0 ? ("INTERNAL" as const) : ("PUBLIC" as const),
      body: `Mensagem ${i}`,
    })),
  });
  for (const who of ["support", "clientTwo"]) {
    let page = (await request(`/support/${ticket.id}`, "GET", undefined, who))
      .data;
    const ids: number[] = page.messages.map((message) => message.id);
    while (page.nextBefore) {
      page = (
        await request(
          `/support/${ticket.id}/messages?before=${page.nextBefore}`,
          "GET",
          undefined,
          who,
        )
      ).data;
      ids.push(...page.messages.map((message) => message.id));
    }
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids.length, who === "support" ? 66 : 33);
  }
  await database.supportTicket.createMany({
    data: Array.from({ length: 15 }, (_, i) => ({
      clientId: accounts.clientTwo!.id,
      subject: `Pesquisa paginação ${i}`,
      categoryCode: "TECHNICAL",
      statusCode: "RESOLVED",
    })),
  });
  const first = await request(
      "/support?q=Pesquisa&status=RESOLVED&category=TECHNICAL&page=1",
      "GET",
      undefined,
      "clientTwo",
    ),
    second = await request(
      "/support?q=Pesquisa&status=RESOLVED&category=TECHNICAL&page=2",
      "GET",
      undefined,
      "clientTwo",
    );
  assert.equal(first.data.total, 15);
  assert.equal(first.data.tickets.length, 12);
  assert.equal(second.data.tickets.length, 3);
  assert.equal(
    new Set(
      [...first.data.tickets, ...second.data.tickets].map((item) => item.id),
    ).size,
    15,
  );
  assert.equal(
    (await request("/support?q=Pesquisa", "GET", undefined, "client")).data
      .total,
    0,
  );
  assert.ok(
    (
      await request(
        "/support?q=clienttwo%40nimbo.test",
        "GET",
        undefined,
        "manager",
      )
    ).data.total >= 15,
  );
  assert.equal(
    (
      await request(`/support?assignee=mine`, "GET", undefined, "support")
    ).data.tickets.every((item) => item.assignee?.id === accounts.support!.id),
    true,
  );
});
test("origem, campos, situações inválidas e vínculos órfãos são rejeitados", async () => {
  const ticket = await fixture();
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/claim`,
        "POST",
        { version: 1 },
        "support",
        "https://invalido.test",
      )
    ).status,
    403,
  );
  for (const path of [
    "/support?page=0",
    "/support?status=INVALID",
    "/support/0",
    "/support/9007199254740991",
    `/support/${ticket.id}/messages?before=-1`,
  ])
    assert.equal((await request(path)).status, 400);
  assert.equal(
    (
      await request(`/support/${ticket.id}`, "PATCH", {
        version: 1,
        statusCode: "UNKNOWN",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        `/support/${ticket.id}/messages`,
        "POST",
        { version: 1, body: "x".repeat(4001) },
        "client",
      )
    ).status,
    400,
  );
  assert.equal(
    (await request(`/support/${ticket.id}/future-action`, "POST", {})).status,
    403,
  );
  await assert.rejects(
    database.supportTicket.create({
      data: { clientId: "missing", subject: "Órfão", categoryCode: "QUESTION" },
    }),
  );
  await assert.rejects(
    database.supportMessage.create({
      data: { ticketId: ticket.id, authorId: "missing", body: "Órfã" },
    }),
  );
  await assert.rejects(
    database.supportTicket.update({
      where: { id: ticket.id },
      data: { categoryCode: "missing" },
    }),
  );
});
