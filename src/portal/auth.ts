import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { User } from "../generated/prisma/client.js";
import type { PortalUser } from "./contracts.js";

const deriveKey = promisify(scrypt);
export const sessionCookie = "nimbo_session";
export const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validateIdentity(body: Record<string, unknown>) {
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  if (!name || name.length > 80)
    throw new HttpError(400, "Informe um nome com até 80 caracteres.");
  if (email.length > 191 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new HttpError(400, "Informe um email válido.");
  }
  return { name, email };
}

export function validatePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 10 || value.length > 128) {
    throw new HttpError(400, "A senha deve ter entre 10 e 128 caracteres.");
  }
  return value;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = (await deriveKey(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  digest: string | undefined,
): Promise<boolean> {
  const [, salt, hash] = (digest ?? "").split(":");
  const expected =
    hash && /^[0-9a-f]{128}$/u.test(hash)
      ? Buffer.from(hash, "hex")
      : Buffer.alloc(64);
  const key = (await deriveKey(
    password,
    salt ?? "nimbo-invalid-credential",
    64,
  )) as Buffer;
  return Boolean(digest) && timingSafeEqual(key, expected);
}

export function tokenHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function newSession() {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    hash: tokenHash(token),
    expiresAt: new Date(Date.now() + sessionLifetime),
  };
}

export function readSessionCookie(
  header: string | undefined,
  cookieName = sessionCookie,
): string | undefined {
  const cookie = header
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = cookie?.slice(cookieName.length + 1);
  return token && /^[0-9a-f]{64}$/u.test(token) ? token : undefined;
}

export function publicUser(user: User): PortalUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt.toISOString(),
  };
}
