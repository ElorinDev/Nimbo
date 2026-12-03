import { createHash } from "node:crypto";

export const repository = "ElorinDev/Nimbo";
export const archiveName = "nimbo.tar.gz";
export const manifestName = "nimbo-release.json";
const api = `https://api.github.com/repos/${repository}`;
const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function version(value) {
  const match = typeof value === "string" && versionPattern.exec(value);
  if (!match) throw new Error("A versão deve ter o formato 1.2.3.");
  const parts = match.slice(1).map(Number);
  if (!parts.every(Number.isSafeInteger))
    throw new Error("Versão fora do intervalo permitido.");
  return parts;
}

export function newer(candidate, installed) {
  const next = version(candidate),
    current = version(installed);
  for (let i = 0; i < 3; i++) {
    if (next[i] !== current[i]) return next[i] > current[i];
  }
  return false;
}

export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

// Credenciais são usadas apenas na API oficial. Nunca seguem o redirecionamento de um asset.
export async function github(path, fetcher = fetch) {
  const response = await fetcher(`${api}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Nimbo-Updater",
      ...(process.env.NIMBO_GITHUB_TOKEN
        ? { Authorization: `Bearer ${process.env.NIMBO_GITHUB_TOKEN}` }
        : {}),
    },
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new Error(
      "Não foi possível consultar as versões no GitHub. Tente novamente mais tarde.",
    );
  return response.json();
}

export function describeRelease(raw) {
  if (!raw || raw.draft || raw.prerelease) return null;
  version(raw.tag_name);
  const assets = raw.assets ?? [];
  const archive = assets.find((a) => a.name === archiveName);
  const manifest = assets.find((a) => a.name === manifestName);
  if (!archive || !manifest || !Number.isSafeInteger(raw.id)) return null;
  for (const asset of [archive, manifest]) {
    if (
      !Number.isSafeInteger(asset.id) ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest ?? "")
    )
      return null;
  }
  return {
    id: raw.id,
    tag: raw.tag_name,
    name: String(raw.name || raw.tag_name).slice(0, 200),
    notes: String(raw.body ?? "").slice(0, 20000),
    publishedAt: raw.published_at,
    url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(raw.tag_name)}`,
    archive: { id: archive.id, sha256: archive.digest.slice(7) },
    manifest: { id: manifest.id, sha256: manifest.digest.slice(7) },
  };
}

export async function latestRelease(fetcher = fetch) {
  return describeRelease(await github("/releases/latest", fetcher));
}

export async function pinnedRelease(id, fetcher = fetch) {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new Error("Identificador de versão inválido.");
  const release = describeRelease(await github(`/releases/${id}`, fetcher));
  if (!release || release.id !== id)
    throw new Error("A versão selecionada não está mais disponível.");
  return release;
}

export async function downloadAsset(asset, limit, fetcher = fetch) {
  let url = `${api}/releases/assets/${asset.id}`;
  let response;
  for (let redirects = 0; redirects < 4; redirects++) {
    const parsed = new URL(url);
    const officialApi = parsed.origin === "https://api.github.com";
    if (
      parsed.protocol !== "https:" ||
      ![
        "api.github.com",
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
      ].includes(parsed.hostname)
    )
      throw new Error("Origem do pacote não permitida.");
    response = await fetcher(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": "Nimbo-Updater",
        ...(officialApi && process.env.NIMBO_GITHUB_TOKEN
          ? { Authorization: `Bearer ${process.env.NIMBO_GITHUB_TOKEN}` }
          : {}),
      },
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    if (!location) throw new Error("Download sem endereço de destino.");
    await response.body?.cancel();
    url = new URL(location, url).href;
  }
  if (!response?.ok || !response.body)
    throw new Error("Falha ao baixar o pacote da versão.");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error("O pacote excede o tamanho permitido.");
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (digest(bytes) !== asset.sha256)
    throw new Error("A integridade do pacote não pôde ser confirmada.");
  return bytes;
}
