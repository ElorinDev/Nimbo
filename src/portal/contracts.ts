export interface PortalUser {
  id: string;
  name: string;
  email: string;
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
  settings: {
    mode: "SLASH" | "PREFIX" | "BOTH";
    prefix: string;
    updatedAt: string;
  };
  clients: { id: string; name: string }[];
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
  createdAt: string;
}

export interface Overview {
  user: PortalUser;
  bot: BotStatus;
  guilds: PortalGuild[];
  clients: (PortalUser & { guildIds: string[] })[];
  events: PortalEvent[];
}
