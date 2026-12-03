export interface ReleaseAsset {
  id: number;
  sha256: string;
}
export interface Release {
  id: number;
  tag: string;
  name: string;
  notes: string;
  publishedAt: string;
  url: string;
  archive: ReleaseAsset;
  manifest: ReleaseAsset;
}
export const repository: string;
export function newer(candidate: string, installed: string): boolean;
export function latestRelease(fetcher?: typeof fetch): Promise<Release | null>;
export function pinnedRelease(
  id: number,
  fetcher?: typeof fetch,
): Promise<Release>;
