import { XMLParser } from "fast-xml-parser";
import type { Rule } from "./config.js";
import { allowedFeed, must, digest } from "./config.js";

type Notice = { key: string; title: string; link: string };
const first = <T>(value: T | T[]) => (Array.isArray(value) ? value[0] : value);
async function bounded(url: string, options: RequestInit = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(9000),
  });
  must(response.ok && response.body, "Fonte indisponível.");
  const reader = response.body.getReader();
  let size = 0;
  const parts: Buffer[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      must(size <= 1500000, "Feed muito grande.");
      parts.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(parts).toString("utf8");
}
export function parseFeed(text: string): Notice {
  must(!/<!DOCTYPE|<!ENTITY/i.test(text), "Feed não suportado.");
  const parsed = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
    parseTagValue: false,
  }).parse(text);
  const entry = first<any>(parsed.feed?.entry ?? parsed.rss?.channel?.item);
  const title = entry?.title?.["#text"] ?? entry?.title;
  const link = first<any>(entry?.link);
  const url = new URL(link?.["@_href"] ?? link);
  must(
    typeof title === "string" &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.href.length < 500,
    "Feed inválido.",
  );
  return { key: digest(url.href), title: title.slice(0, 220), link: url.href };
}
let twitch: { token: string; until: number } | undefined;
export async function notice(r: Rule): Promise<Notice> {
  const id = r.trigger!;
  if (r.featureCode === "TWITCH") {
    const client_id = process.env.TWITCH_CLIENT_ID,
      client_secret = process.env.TWITCH_CLIENT_SECRET;
    must(client_id && client_secret, "Twitch não configurada.");
    if (!twitch || twitch.until < Date.now()) {
      const data = JSON.parse(
        await bounded("https://id.twitch.tv/oauth2/token", {
          method: "POST",
          body: new URLSearchParams({
            client_id,
            client_secret,
            grant_type: "client_credentials",
          }),
        }),
      );
      twitch = {
        token: data.access_token,
        until: Date.now() + Number(data.expires_in) * 1000 - 60000,
      };
    }
    const stream = JSON.parse(
      await bounded(
        "https://api.twitch.tv/helix/streams?user_login=" +
          encodeURIComponent(id),
        {
          headers: {
            "Client-Id": client_id,
            Authorization: "Bearer " + twitch.token,
          },
        },
      ),
    ).data[0];
    return stream
      ? {
          key: String(stream.id),
          title: String(stream.title).slice(0, 220),
          link: "https://www.twitch.tv/" + id,
        }
      : { key: "offline", title: "", link: "" };
  }
  const yt = r.featureCode === "YOUTUBE";
  must(yt || allowedFeed(id), "Feed não autorizado.");
  return parseFeed(
    await bounded(
      yt
        ? "https://www.youtube.com/feeds/videos.xml?channel_id=" +
            encodeURIComponent(id)
        : id,
    ),
  );
}
