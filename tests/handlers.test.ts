import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MessageFlags,
  MessageFlagsBitField,
  PermissionFlagsBits,
  PermissionsBitField,
} from "discord.js";
import type { Interaction, Message } from "discord.js";
import { handleInteraction, handleMessage } from "../src/handlers.js";
import { customId } from "../src/panels.js";
import type {
  CommandMode,
  Settings,
  SettingsRepository,
} from "../src/settings.js";

const ownerId = "111111111111111111";
const guildId = "222222222222222222";

function repositoryStub() {
  let settings: Settings = {
    guildId,
    mode: "BOTH",
    prefix: "!",
    updatedAt: new Date(),
  };
  let reads = 0;
  let writes = 0;
  let features = ["CUSTOM_PREFIX"];
  const repository = {
    async get() {
      reads += 1;
      return settings;
    },
    async getForExecution() {
      reads += 1;
      return settings;
    },
    async getHelpData() {
      reads += 1;
      return {
        settings,
        entitlement: {
          planId: "free",
          planName: "Free",
          premium: false,
          paidUntil: null,
          features,
        },
      };
    },
    async setMode(_guildId: string, mode: CommandMode) {
      writes += 1;
      settings = { ...settings, mode };
      return settings;
    },
    async setPrefix(_guildId: string, prefix: string) {
      writes += 1;
      settings = { ...settings, prefix };
      return settings;
    },
  } as unknown as SettingsRepository;
  return {
    repository,
    reads: () => reads,
    writes: () => writes,
    setFeatures: (values: string[]) => {
      features = values;
    },
  };
}

function interactionStub(
  kind: "button" | "select" | "modal" | "slash",
  action = "home",
  admin = false,
) {
  const calls: Array<{ method: string; payload?: any }> = [];
  const interaction = {
    user: { id: ownerId, username: "Cliente", globalName: null },
    guildId,
    guild: {
      id: guildId,
      name: "Comunidade",
      memberCount: 10,
      createdTimestamp: Date.now(),
    },
    client: {
      user: {
        displayAvatarURL: () =>
          "https://cdn.discordapp.com/embed/avatars/0.png",
      },
    },
    memberPermissions: new PermissionsBitField(
      admin ? [PermissionFlagsBits.ManageGuild] : [],
    ),
    commandName: "ajuda",
    customId: `nimbo:${ownerId}:${action}`,
    values: ["PREFIX"],
    fields: { getTextInputValue: () => "?" },
    message: { flags: new MessageFlagsBitField(MessageFlags.Ephemeral) },
    isChatInputCommand: () => kind === "slash",
    isButton: () => kind === "button",
    isStringSelectMenu: () => kind === "select",
    isModalSubmit: () => kind === "modal",
    inCachedGuild: () => true,
    async reply(payload: unknown) {
      calls.push({ method: "reply", payload });
    },
    async deferReply(payload: unknown) {
      calls.push({ method: "deferReply", payload });
    },
    async deferUpdate() {
      calls.push({ method: "deferUpdate" });
    },
    async editReply(payload: unknown) {
      calls.push({ method: "editReply", payload });
    },
    async showModal(payload: unknown) {
      calls.push({ method: "showModal", payload });
    },
  };
  return {
    raw: interaction,
    interaction: interaction as unknown as Interaction,
    calls,
  };
}

test("um cliente não consegue salvar configurações administrativas por um componente direto", async () => {
  const state = repositoryStub();
  for (const [kind, action] of [
    ["select", "mode"],
    ["button", "prefix"],
    ["modal", "prefix-submit"],
  ] as const) {
    const fake = interactionStub(kind, action);
    await handleInteraction(fake.interaction, state.repository, true);
    assert.equal(fake.calls[0]?.method, "reply");
    assert.match(fake.calls[0]?.payload.content, /Gerenciar servidor/u);
  }
  assert.equal(state.writes(), 0);
  assert.equal(state.reads(), 0);
});

test("mesmo um administrador deve usar seu próprio painel", async () => {
  const state = repositoryStub();
  const fake = interactionStub("select", "mode", true);
  fake.raw.customId = customId("333333333333333333", "mode");
  await handleInteraction(fake.interaction, state.repository, true);
  assert.match(fake.calls[0]?.payload.content, /própria central/u);
  assert.equal(state.writes(), 0);
});

test("o administrador altera o modo e recebe o painel atualizado", async () => {
  const state = repositoryStub();
  const fake = interactionStub("select", "mode", true);
  await handleInteraction(fake.interaction, state.repository, true);
  assert.equal(fake.calls[0]?.method, "deferUpdate");
  assert.equal(state.writes(), 1);
  assert.equal((await state.repository.get(guildId)).mode, "PREFIX");
  assert.equal(fake.calls.at(-1)?.method, "editReply");
});

test("o primeiro clique no painel por mensagem abre uma resposta privada", async () => {
  const state = repositoryStub();
  const fake = interactionStub("button", "clients");
  fake.raw.message.flags = new MessageFlagsBitField();
  await handleInteraction(fake.interaction, state.repository, true);
  assert.equal(fake.calls[0]?.method, "deferReply");
  assert.equal(fake.calls[0]?.payload.flags, MessageFlags.Ephemeral);
});

test("/ajuda orienta o usuário no modo prefixo e mantém recuperação administrativa", async () => {
  const state = repositoryStub();
  await state.repository.setMode(guildId, "PREFIX");
  const fake = interactionStub("slash", "home", true);
  await handleInteraction(fake.interaction, state.repository, true);
  const payload = fake.calls.at(-1)?.payload;
  assert.match(payload.content, /!ajuda/u);
  assert.ok(
    JSON.stringify(payload.components).includes(customId(ownerId, "admin")),
  );
});

test("botões antigos não habilitam prefixos quando o recurso está indisponível", async () => {
  const state = repositoryStub();
  const fake = interactionStub("select", "mode", true);
  await handleInteraction(fake.interaction, state.repository, false);
  assert.equal(state.writes(), 0);
  assert.equal(fake.calls[0]?.method, "reply");
});

test("o administrador pode salvar o prefixo pelo modal", async () => {
  const state = repositoryStub();
  const fake = interactionStub("modal", "prefix-submit", true);
  await handleInteraction(fake.interaction, state.repository, true);
  assert.equal(state.writes(), 1);
  assert.equal((await state.repository.get(guildId)).prefix, "?");
  assert.equal(fake.calls[0]?.method, "deferReply");
});

test("o comando por mensagem abre a central do usuário com o prefixo configurado", async () => {
  const state = repositoryStub();
  await state.repository.setPrefix(guildId, "@");
  const fake = interactionStub("slash");
  const replies: unknown[] = [];
  const message = {
    content: "@ajuda",
    author: { ...fake.raw.user, bot: false },
    webhookId: null,
    guildId,
    guild: fake.raw.guild,
    client: fake.raw.client,
    member: { permissions: fake.raw.memberPermissions },
    inGuild: () => true,
    async reply(payload: unknown) {
      replies.push(payload);
    },
  } as unknown as Message;
  await handleMessage(message, state.repository, true);
  assert.equal(replies.length, 1);
  assert.ok(JSON.stringify(replies[0]).includes(customId(ownerId, "home")));
  assert.ok(!JSON.stringify(replies[0]).includes("Meu acesso"));
  assert.ok(!JSON.stringify(replies[0]).includes("Plano do servidor"));
});

test("a central por barra é privada e identifica somente quem chamou no servidor atual", async () => {
  const state = repositoryStub(),
    fake = interactionStub("slash");
  await handleInteraction(fake.interaction, state.repository, true);
  assert.equal(fake.calls[0]?.method, "deferReply");
  assert.equal(fake.calls[0]?.payload.flags, MessageFlags.Ephemeral);
  assert.match(JSON.stringify(fake.calls.at(-1)?.payload), /Central de ajuda/u);
  const profile = interactionStub("select", "category");
  profile.raw.values = ["profile"];
  await handleInteraction(profile.interaction, state.repository, true);
  const result = JSON.stringify(profile.calls.at(-1)?.payload);
  assert.ok(result.includes(ownerId));
  assert.ok(result.includes(guildId));
  assert.ok(!result.includes("email"));
});

test("categoria administrativa falsificada exige permissão atual mesmo em menus antigos", async () => {
  for (const action of ["category", "client-page"]) {
    const state = repositoryStub(),
      fake = interactionStub("select", action);
    fake.raw.values = ["admin"];
    await handleInteraction(fake.interaction, state.repository, true);
    assert.equal(fake.calls[0]?.method, "reply");
    assert.match(fake.calls[0]?.payload.content, /Gerenciar servidor/u);
    assert.equal(state.reads(), 0);
    assert.equal(state.writes(), 0);
  }
});

test("outro membro não pode abrir a categoria pessoal de quem chamou", async () => {
  const state = repositoryStub(),
    fake = interactionStub("select", "category", true);
  fake.raw.customId = customId("333333333333333333", "category");
  fake.raw.values = ["profile"];
  await handleInteraction(fake.interaction, state.repository, true);
  assert.match(fake.calls[0]?.payload.content, /própria central/u);
  assert.equal(state.reads(), 0);
});

test("recurso retirado do plano bloqueia o modal de prefixo de mensagens antigas", async () => {
  const state = repositoryStub();
  state.setFeatures([]);
  const fake = interactionStub("button", "prefix", true);
  await handleInteraction(fake.interaction, state.repository, true);
  assert.equal(fake.calls[0]?.method, "reply");
  assert.match(fake.calls[0]?.payload.content, /plano deste servidor/u);
  assert.equal(state.writes(), 0);
  assert.ok(!fake.calls.some((call) => call.method === "showModal"));
});

test("mensagens comuns, de bots e de webhooks são ignoradas", async () => {
  const state = repositoryStub();
  const messages = [
    { content: "Olá", author: { bot: false }, webhookId: null },
    { content: "!ajuda", author: { bot: true }, webhookId: null },
    { content: "!ajuda", author: { bot: false }, webhookId: "webhook" },
  ];
  for (const message of messages) {
    await handleMessage(
      { ...message, inGuild: () => true } as unknown as Message,
      state.repository,
      true,
    );
  }
  assert.equal(state.reads(), 0);
});
