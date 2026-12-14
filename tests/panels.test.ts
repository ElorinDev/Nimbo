import assert from "node:assert/strict";
import { test } from "node:test";
import { helpCommand } from "../src/commands.js";
import {
  availableCommands,
  buildPanel,
  clientPortalUrl,
  customId,
  parseCustomId,
  prefixModal,
} from "../src/panels.js";
import type { PanelContext, PanelPage } from "../src/panels.js";

const context: PanelContext = {
  viewerId: "111111111111111111",
  viewerName: "Cliente",
  guildId: "222222222222222222",
  guildName: "Comunidade Nimbo",
  memberCount: 150,
  guildCreatedAt: Date.UTC(2026, 0, 1),
  botAvatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png",
  isAdmin: true,
  prefixCommandsEnabled: true,
  entitlement: {
    planId: "free",
    planName: "Free",
    premium: false,
    paidUntil: null,
    features: ["CUSTOM_PREFIX"],
    limits: {},
  },
  portalUrl: "https://nimbo.example/clientes",
  settings: {
    guildId: "222222222222222222",
    mode: "BOTH",
    prefix: "!",
    updatedAt: new Date(),
  },
};

test("a aplicação registra somente ajuda, sem subcomandos", () => {
  const command = helpCommand.toJSON();
  assert.equal(command.name, "ajuda");
  assert.equal(command.options?.length ?? 0, 0);
});

test("todos os painéis e o modal geram payloads válidos para o Discord", () => {
  const pages: PanelPage[] = [
    "home",
    "clients",
    "profile",
    "server",
    "plan",
    "guide",
    "admin",
  ];
  for (const page of pages) {
    const panel = buildPanel(page, context);
    assert.ok(panel.embeds[0]?.toJSON().title);
    assert.ok(panel.components.length <= 5);
    for (const row of panel.components) {
      const payload = row.toJSON();
      assert.ok(
        payload.components.length > 0 && payload.components.length <= 5,
      );
      for (const component of payload.components) {
        if ("url" in component) {
          assert.equal(component.url, context.portalUrl);
          assert.equal(component.style, 5);
        } else
          assert.ok(
            "custom_id" in component && component.custom_id?.length <= 100,
          );
      }
    }
    assert.deepEqual(panel.allowedMentions.parse, []);
  }
  assert.equal(
    prefixModal(context.viewerId).toJSON().custom_id,
    customId(context.viewerId, "prefix-submit"),
  );
});

test("a primeira tela oferece as categorias diretamente e o painel do cliente", () => {
  const home = buildPanel("home", context),
    payload = home.components[0]!.toJSON().components[0]!;
  assert.ok("options" in payload);
  assert.deepEqual(
    payload.options.map((option) => option.value),
    ["profile", "server", "admin", "plan", "guide"],
  );
  assert.ok(!JSON.stringify(home).includes('"label":"Clientes"'));
  assert.ok(!JSON.stringify(home).includes("/administracao"));
  assert.ok(JSON.stringify(home).includes('"label":"Abrir painel web"'));
  assert.deepEqual(buildPanel("clients", context), home);
});

test("as páginas explicam uso, permissão e plano sem inventar comandos", () => {
  for (const page of ["profile", "server", "plan", "guide", "admin"] as const) {
    const json = buildPanel(page, context).embeds[0]!.toJSON();
    for (const field of ["Como usar", "Permissão necessária", "Disponível em"])
      assert.ok(json.fields?.some((item) => item.name === field));
    assert.ok(!JSON.stringify(json).includes("/ticket"));
    assert.ok(!JSON.stringify(json).includes("/servidor"));
  }
});

test("plano e recursos diferenciam Free, Premium e prefixo indisponível", () => {
  const free = JSON.stringify(
    buildPanel("plan", {
      ...context,
      entitlement: { ...context.entitlement, features: [] },
    }),
  );
  assert.match(free, /Não incluída no plano/u);
  assert.match(free, /Não incluído no plano/u);
  assert.ok(!free.includes("!ajuda"));
  const premium = JSON.stringify(
    buildPanel("plan", {
      ...context,
      entitlement: {
        planId: "premium",
        planName: "Nimbo Premium",
        premium: true,
        paidUntil: "2027-01-03T00:00:00Z",
        features: ["CUSTOM_PREFIX", "ACTIVITY_EXPORT"],
        limits: { ACTIVITY_EXPORT: 1000 },
      },
    }),
  );
  assert.match(premium, /1.000 eventos/u);
  assert.match(premium, /Período pago até/u);
  const unavailable = buildPanel("admin", {
    ...context,
    entitlement: { ...context.entitlement, features: [] },
  });
  const menu = unavailable.components[0]!.toJSON().components[0]!;
  assert.ok("options" in menu);
  assert.deepEqual(
    menu.options.map((option) => option.value),
    ["SLASH"],
  );
});

test("os links do painel são canônicos e não transportam segredos ou credenciais", () => {
  assert.equal(
    clientPortalUrl("https://nimbo.example/administracao?token=privado#config"),
    "https://nimbo.example/clientes",
  );
  for (const value of [
    "javascript:alert(1)",
    "ftp://nimbo.example",
    "https://user:password@nimbo.example",
    "inválido",
  ])
    assert.equal(clientPortalUrl(value), null);
  const local = buildPanel("home", {
    ...context,
    portalUrl: clientPortalUrl("http://localhost:3000"),
  });
  assert.match(JSON.stringify(local), /computador que executa o Nimbo/u);
});

test("o menu administrativo é oferecido conforme a permissão", () => {
  const memberContext = { ...context, isAdmin: false };
  const panel = JSON.stringify(buildPanel("home", memberContext));
  assert.ok(!panel.includes(customId(context.viewerId, "admin")));
  assert.throws(() => buildPanel("admin", memberContext));
});

test("a indisponibilidade global de prefixos preserva acesso por barra", () => {
  const settings = { ...context.settings, mode: "PREFIX" as const };
  assert.equal(availableCommands(settings, false), "`/ajuda`");
  const panel = buildPanel("admin", {
    ...context,
    settings,
    prefixCommandsEnabled: false,
  });
  const selectRow = panel.components[0]?.toJSON();
  const menu = selectRow?.components[0];
  assert.ok(menu && "options" in menu);
  assert.deepEqual(
    menu.options.map((option) => option.value),
    ["SLASH"],
  );
});

test("componentes identificam o dono do painel e rejeitam identificadores malformados", () => {
  assert.deepEqual(parseCustomId(customId(context.viewerId, "admin")), {
    ownerId: context.viewerId,
    action: "admin",
  });
  assert.equal(parseCustomId("nimbo:123:admin"), undefined);
  assert.equal(
    parseCustomId(`nimbo:${context.viewerId}:admin:extra`),
    undefined,
  );
  assert.equal(
    parseCustomId(`nimbo:${context.viewerId}:desconhecido`),
    undefined,
  );
});
