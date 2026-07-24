import { env } from "../lib/env";

const BASE_URL = "https://api-voice.botnoi.ai";

export async function synthesizeSpeech(text: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/openapi/v1/generate_audio_v2`, {
    method: "POST",
    headers: {
      "botnoi-token": env.botnoiApiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text,
      speaker: env.botnoiVoiceId,
      volume: 1,
      speed: 1,
      type_media: "mp3",
      save_file: "true",
      language: "th",
      page: "user",
    }),
  });
  if (!res.ok) {
    throw new Error(`Botnoi Voice request failed: ${res.status}`);
  }
  const data = (await res.json()) as { audio_url: string };
  return data.audio_url;
}

export function isAllowedAudioProxyUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  return parsed.hostname.endsWith(".amazonaws.com");
}

export function buildAudioProxyPath(botnoiAudioUrl: string): string {
  return `/audio-proxy?url=${encodeURIComponent(botnoiAudioUrl)}`;
}
