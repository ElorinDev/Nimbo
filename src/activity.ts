export const activityCategories = {
  all: "Todas as categorias",
  access: "Acessos",
  clients: "Clientes",
  team: "Equipe",
  servers: "Servidores",
  billing: "Planos e cobrança",
  updates: "Atualizações",
  account: "Contas",
  system: "Sistema",
};
type Category = keyof typeof activityCategories;
export const activityActions: Record<
  string,
  { label: string; category: Category }
> = {
  LOGIN: { label: "Login no portal", category: "access" },
  DISCORD_LOGIN: { label: "Acesso pelo Discord", category: "access" },
  PASSWORD_RECOVERED: { label: "Senha recuperada", category: "access" },
  CLIENT_CREATED: { label: "Cliente cadastrado", category: "clients" },
  CLIENT_UPDATED: { label: "Cliente atualizado", category: "clients" },
  ADMIN_INVITED: { label: "Convite administrativo", category: "team" },
  ADMIN_REGISTERED: { label: "Administrador cadastrado", category: "team" },
  ADMIN_REQUEST_DECLINED: { label: "Solicitação recusada", category: "team" },
  ADMIN_REMOVED: { label: "Administrador removido", category: "team" },
  ADMIN_SUSPENDED: { label: "Administrador suspenso", category: "team" },
  ADMIN_REACTIVATED: { label: "Administrador reativado", category: "team" },
  ADMIN_INVITE_REVOKED: { label: "Convite revogado", category: "team" },
  ADMIN_ROLE_CREATED: { label: "Cargo criado", category: "team" },
  ADMIN_ROLE_UPDATED: { label: "Permissões do cargo alteradas", category: "team" },
  ADMIN_ROLE_REMOVED: { label: "Cargo excluído", category: "team" },
  ADMIN_MEMBER_ROLE_UPDATED: { label: "Cargo do membro alterado", category: "team" },
  COMMAND_UPDATED: { label: "Configuração alterada", category: "servers" },
  PLAN_UPDATED: { label: "Plano atualizado", category: "billing" },
  SUBSCRIPTION_CREATED: { label: "Assinatura criada", category: "billing" },
  SUBSCRIPTION_UPDATED: { label: "Assinatura atualizada", category: "billing" },
  INVOICE_UPDATED: { label: "Cobrança atualizada", category: "billing" },
  UPDATE_REQUESTED: { label: "Atualização solicitada", category: "updates" },
  ACCOUNT_UPDATED: { label: "Perfil atualizado", category: "account" },
  PORTAL_CREATED: { label: "Portal configurado", category: "system" },
};
export function describeActivity(action: string) {
  return Object.hasOwn(activityActions, action)
    ? activityActions[action]!
    : { label: "Evento do sistema", category: "system" as const };
}
