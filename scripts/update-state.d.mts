export interface UpdateJob {
  id: string;
  release: { id: number; tag: string };
  requestedBy: { id: string; name: string };
  phase: string;
  message: string;
  startedAt: string;
  updatedAt: string;
  committed: boolean;
  events: { phase: string; message: string; at: string }[];
}
export const terminal: Set<string>;
export function inside(root: string, ...parts: string[]): string;
export function lockPath(home: string): string;
export function readJson<T = any>(path: string, fallback?: T): T;
export function writeJson(path: string, value: unknown): void;
export function history(home: string): UpdateJob[];
export function readJob(home: string, id: string): UpdateJob | null;
export function jobDirectory(home: string, id: string): string;
export function releaseLock(home: string, id: string): void;
export function saveJob(home: string, job: UpdateJob): void;
