// Each inner group is an alternative requirement (e.g. products OR roles).
export const commandCatalog = [
  ["ban", "Moderação", "Bane um membro e registra o motivo.", ["BAN"]],
  ["kick", "Moderação", "Expulsa um membro e registra o motivo.", ["KICK"]],
  [
    "mute",
    "Moderação",
    "Silencia um membro por um período em minutos.",
    ["MUTE"],
  ],
  ["limpar", "Moderação", "Remove mensagens recentes deste canal.", ["CLEAN"]],
  ["saldo", "Economia", "Consulta seu saldo de moedas virtuais.", ["WALLET"]],
  ["daily", "Economia", "Resgata sua recompensa diária.", ["WALLET", "DAILY"]],
  [
    "loja",
    "Economia",
    "Mostra produtos e preços da loja.",
    ["WALLET", ["STORE", "BUY_ROLE"]],
  ],
  [
    "comprar",
    "Economia",
    "Escolha um item para comprar com moedas virtuais.",
    ["WALLET", ["STORE", "BUY_ROLE"]],
  ],
  ["rank", "Experiência", "Consulta sua posição no ranking de XP.", ["RANK"]],
  [
    "nivel",
    "Experiência",
    "Mostra seu nível e progresso de XP.",
    ["LEVEL_CARD"],
  ],
  ["ranking", "Experiência", "Mostra os dez líderes em XP.", ["RANK"]],
  [
    "ticket",
    "Atendimento",
    "Abre o formulário no canal de atendimento.",
    ["TICKET", "OPEN_LIMIT"],
  ],
  ["fechar", "Atendimento", "Encerra o ticket deste tópico.", ["TICKET"]],
  [
    "assumir",
    "Atendimento",
    "Assume o ticket deste tópico.",
    ["TICKET", "CLAIM"],
  ],
  [
    "sorteio",
    "Participação",
    "Cria um sorteio neste canal.",
    ["GIVEAWAY", "WINNERS"],
  ],
  [
    "enquete",
    "Participação",
    "Cria uma enquete de sim ou não neste canal.",
    ["POLL"],
  ],
  ["servidor", "Informações", "Mostra dados do servidor atual.", []],
  ["usuario", "Informações", "Exibe o perfil de um membro.", ["USER_INFO"]],
  ["avatar", "Informações", "Mostra o avatar de um membro.", ["USER_INFO"]],
  ["configurar", "Administração", "Abre as configurações do servidor.", []],
  [
    "backup",
    "Administração",
    "Salva uma cópia das regras da comunidade.",
    ["BACKUP"],
  ],
  [
    "restaurar",
    "Administração",
    "Escolhe uma cópia para restaurar as regras da comunidade.",
    [["BACKUP", "AUTO_BACKUP"]],
  ],
] as const;
export type CommandSpec = (typeof commandCatalog)[number];
export type CommandName = CommandSpec[0];
export const findCommand = (name: string) =>
  commandCatalog.find(([key]) => key === name);
export function missingFeatures(
  spec: CommandSpec,
  features: readonly string[],
) {
  const required: readonly (string | readonly string[])[] = spec[3];
  return required
    .map((f) => (typeof f === "string" ? [f] : f))
    .filter((group) => !group.some((f) => features.includes(f)));
}
export type CommandPlan = {
  id: string;
  name: string;
  code: string;
  features: string[];
  blocked: string[];
  revision: string;
};
