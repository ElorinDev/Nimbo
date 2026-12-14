export const supportStatuses = {
  OPEN: "Aberto",
  IN_PROGRESS: "Em atendimento",
  WAITING_CUSTOMER: "Aguardando cliente",
  RESOLVED: "Resolvido",
} as const;
export const supportCategories = {
  TECHNICAL: "Problema técnico",
  BILLING: "Pagamento e assinatura",
  QUESTION: "Dúvida",
  OTHER: "Outro assunto",
} as const;
export type SupportStatusCode = keyof typeof supportStatuses;
export type SupportCategoryCode = keyof typeof supportCategories;
export interface SupportTicketItem {
  id: number;
  subject: string;
  categoryCode: SupportCategoryCode;
  statusCode: SupportStatusCode;
  version: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  client: {
    id: string;
    name: string;
    email: string | null;
    discordUsername: string | null;
  };
  guild: {
    id: string;
    name: string;
    planName: string;
    premium: boolean;
    priority: number;
  } | null;
  assignee: { id: string; name: string; available: boolean } | null;
}
export interface SupportMessageItem {
  id: number;
  body: string;
  kind: "PUBLIC" | "INTERNAL";
  author: { id: string; name: string; staff: boolean };
  createdAt: string;
}
export interface SupportMessages {
  messages: SupportMessageItem[];
  nextBefore: number | null;
}
export interface SupportDetail extends SupportMessages {
  ticket: SupportTicketItem;
}
export interface SupportList {
  tickets: SupportTicketItem[];
  summary: Record<SupportStatusCode, number> & { unassigned: number };
  total: number;
  page: number;
  pageSize: number;
  agents: { id: string; name: string; roleName: string }[];
}
