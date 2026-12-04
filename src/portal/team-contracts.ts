import type { PortalEvent } from "./contracts.js";

export interface TeamSummary {
  active: number;
  suspended: number;
  pending: number;
  openInvites: number;
}
export interface TeamMember {
  adminRoleId: string | null;
  adminRoleName: string;
  fullAccess: boolean;
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}
export interface TeamOverview {
  administratorCount: number;
  assignableRoles: { id: string; name: string }[];
  currentUserId: string;
  summary: TeamSummary;
  admins: TeamMember[];
  mailReady: boolean;
}
export interface TeamMemberDetail extends TeamMember {
  permissions: string[];
  events: PortalEvent[];
}
export interface TeamRequest {
  id: string;
  name: string;
  email: string;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
}
export interface TeamInvite extends TeamRequest {
  adminRoleId: string | null;
  adminRoleName: string;
  issuedAt: string | null;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  inviteStatus: "active" | "expired" | "used" | "revoked";
}
export interface TeamRecords<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface IssuedTeamInvite {
  adminRoleId: string;
  adminRoleName: string;
  requestId: string;
  name: string;
  email: string;
  url: string;
  emailSent: boolean;
  expiresAt: string;
}
