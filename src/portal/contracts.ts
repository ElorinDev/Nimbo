export interface PortalUser {
  adminAccess?: import("../admin-permissions.js").AdminAccess;
  id: string;
  name: string;
  email: string | null;
  role: "ADMIN" | "CLIENT";
  active: boolean;
  createdAt: string;
}

export interface PortalGuild {
  id: string;
  name: string;
  iconUrl: string | null;
  members: number | null;
  installed: boolean;
  owner: {
    discordId: string;
    name: string | null;
    clientId: string | null;
  } | null;
  observedAt: string | null;
  createdAt: string;
  settings: {
    mode: "SLASH" | "PREFIX" | "BOTH";
    prefix: string;
    updatedAt: string;
  };
  clients: { id: string; name: string }[];
  entitlement: GuildEntitlement;
}

export interface BotStatus {
  online: boolean;
  configured: boolean;
  name: string;
  latency: number | null;
  uptimeSeconds: number;
  prefixCommandsEnabled: boolean;
  inviteUrl: string | null;
}

export interface PortalEvent {
  id: string;
  action: string;
  detail: string;
  author: string;
  guildId: string | null;
  authorId: string | null;
  guildName: string | null;
  createdAt: string;
}

export interface Overview {
  availableGuilds: { id: string; name: string; iconUrl: string | null }[];
  discordLinked: boolean;
  discordReady: boolean;
  hasPassword: boolean;
  billingEmail: string | null;
  user: PortalUser;
  bot: BotStatus;
  guilds: PortalGuild[];
  clients: (PortalUser & {
    guildIds: string[];
    hasPassword: boolean;
    discordLinked: boolean;
    discordId: string | null;
    discordUsername: string | null;
    billingEmail: string | null;
    company: string | null;
    phone: string | null;
    notes: string | null;
    lastLoginAt: string | null;
  })[];
  events: PortalEvent[];
}

export interface GuildEntitlement {
  planId: string;
  planName: string;
  premium: boolean;
  paidUntil: string | null;
  features: string[];
  limits: Record<string, number>;
}
export interface BillingPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  active: boolean;
  features: string[];
  revision: string;
  limits: Record<string, number>;
  prices: { id: string; amountCents: number; everyMonths: number }[];
  price: BillingPlan["prices"][number] | null;
}
export interface BillingOverview {
  ready: boolean;
  missing: string[];
  features: { code: string; name: string; description: string }[];
  plans: BillingPlan[];
  subscriptions: {
    id: string;
    guildId: string;
    planName: string;
    status: string;
    amountCents: number;
    everyMonths: number;
    payer: string;
    canCancel: boolean;
    checkoutUrl: string | null;
    createdAt: string;
    lastSyncedAt: string | null;
  }[];
  invoices: {
    id: string;
    guildId: string;
    subscriptionId: string;
    amountCents: number;
    status: string;
    dueAt: string;
    paidUntil: string;
  }[];
  entitlements: (GuildEntitlement & { guildId: string })[];
}

export interface PremiumRecoveryOverview {
  ready: boolean;
  subscriptions: {
    id: string;
    planName: string;
    payer: string;
    createdAt: string;
  }[];
}

export interface PremiumRecoveryResult {
  entitlement: GuildEntitlement;
  invoiceId: string;
}
