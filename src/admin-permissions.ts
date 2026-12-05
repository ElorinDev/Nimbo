export const adminPermissions = [
  {
    code: "SERVERS_VIEW",
    name: "Consultar servidores clientes",
    group: "Servidores",
  },
  { code: "CLIENTS_VIEW", name: "Consultar clientes", group: "Clientes" },
  {
    code: "PREMIUM_RECOVER",
    name: "Recuperar Premium de pagamentos confirmados",
    group: "Servidores",
  },
  { code: "CLIENTS_CREATE", name: "Cadastrar clientes", group: "Clientes" },
  {
    code: "CLIENTS_EDIT",
    name: "Editar contatos e anotações",
    group: "Clientes",
  },
  {
    code: "CLIENTS_ACCESS",
    name: "Alterar identificação, senha, situação e vínculos",
    group: "Clientes",
  },
  {
    code: "BILLING_VIEW",
    name: "Consultar planos e cobranças",
    group: "Financeiro",
  },
  { code: "PLANS_CREATE", name: "Criar planos", group: "Financeiro" },
  { code: "PLANS_EDIT", name: "Alterar planos e preços", group: "Financeiro" },
  {
    code: "SUBSCRIPTIONS_SYNC",
    name: "Sincronizar assinaturas",
    group: "Financeiro",
  },
  {
    code: "SUBSCRIPTIONS_CANCEL",
    name: "Cancelar assinaturas",
    group: "Financeiro",
  },
  { code: "ACTIVITY_VIEW", name: "Consultar atividades", group: "Atividades" },
  {
    code: "ACTIVITY_EXPORT",
    name: "Exportar histórico permitido pelo plano",
    group: "Atividades",
  },
  {
    code: "UPDATES_VIEW",
    name: "Consultar atualizações",
    group: "Atualizações",
  },
  {
    code: "UPDATES_APPLY",
    name: "Instalar atualizações",
    group: "Atualizações",
    administratorOnly: true,
  },
  { code: "TEAM_VIEW", name: "Consultar a equipe", group: "Equipe" },
  {
    code: "SUPPORT_VIEW",
    name: "Consultar atendimentos e anotações internas",
    group: "Atendimento",
  },
  {
    code: "SUPPORT_REPLY",
    name: "Assumir e atender os próprios chamados",
    group: "Atendimento",
  },
  {
    code: "SUPPORT_ASSIGN",
    name: "Distribuir chamados e gerenciar situações",
    group: "Atendimento",
  },
  {
    code: "TEAM_MANAGE",
    name: "Convidar e gerenciar membros",
    group: "Equipe",
    administratorOnly: true,
  },
  {
    code: "ROLES_MANAGE",
    name: "Gerenciar e atribuir cargos",
    group: "Equipe",
    administratorOnly: true,
  },
] as const;
export type AdminPermission = (typeof adminPermissions)[number]["code"];
export interface AdminAccess {
  roleId: string | null;
  roleName: string;
  fullAccess: boolean;
  permissions: AdminPermission[];
}
export function can(
  access: AdminAccess | undefined,
  permission: AdminPermission,
) {
  return access?.permissions.includes(permission) ?? false;
}
export const permissionDependencies: Partial<
  Record<AdminPermission, AdminPermission>
> = {
  PREMIUM_RECOVER: "SERVERS_VIEW",
  CLIENTS_CREATE: "CLIENTS_VIEW",
  CLIENTS_EDIT: "CLIENTS_VIEW",
  CLIENTS_ACCESS: "CLIENTS_VIEW",
  PLANS_CREATE: "BILLING_VIEW",
  PLANS_EDIT: "BILLING_VIEW",
  SUBSCRIPTIONS_SYNC: "BILLING_VIEW",
  SUBSCRIPTIONS_CANCEL: "BILLING_VIEW",
  ACTIVITY_EXPORT: "ACTIVITY_VIEW",
  UPDATES_APPLY: "UPDATES_VIEW",
  SUPPORT_REPLY: "SUPPORT_VIEW",
  SUPPORT_ASSIGN: "SUPPORT_VIEW",
};
