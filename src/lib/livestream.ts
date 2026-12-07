// Livestreaming (Finding 16, 7 Dec 2026): provider links -> embeddable player URLs.
// Streams are embedded from their public links; no provider secrets are stored or
// sent to the browser.

/** A message written for the user (form validation); safe to show as-is. */
export class FormProblem extends Error {}

export type StreamProvider = "youtube" | "facebook" | "jitsi" | "custom";
export type StreamStatus = "scheduled" | "live" | "completed" | "cancelled";

export const PROVIDERS: { value: StreamProvider; label: string; hint: string }[] = [
  { value: "youtube", label: "YouTube Live", hint: "A YouTube video, live or channel link, e.g. https://www.youtube.com/watch?v=… or https://youtube.com/channel/UC…/live" },
  { value: "facebook", label: "Facebook Live", hint: "The public Facebook video link, e.g. https://www.facebook.com/yourchurch/videos/…" },
  { value: "jitsi", label: "Jitsi Meet", hint: "A meeting link, e.g. https://meet.jit.si/YourChurchSunday" },
  { value: "custom", label: "Custom", hint: "An https embed link from your streaming service" },
];

export const STATUS_LABELS: Record<StreamStatus, string> = {
  scheduled: "Upcoming",
  live: "Live",
  completed: "Completed",
  cancelled: "Cancelled",
};

export interface LivestreamConfig {
  id: string;
  tenant_id: string;
  name: string;
  platform_type: StreamProvider;
  platform_url: string;
  embed_url: string | null;
  subscribe_url: string | null;
  subscribe_label: string | null;
  is_default: boolean;
}

export interface LivestreamSchedule {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  start_time: string;
  stream_provider: StreamProvider | null;
  stream_url: string | null;
  jitsi_room: string | null;
  config_id: string | null;
  chat_enabled: boolean | null;
  is_published: boolean;
  status: StreamStatus;
  is_live: boolean | null;
  started_at: string | null;
  ended_at: string | null;
  recording_url: string | null;
  thumbnail_url: string | null;
  pastor_name: string | null;
  created_at: string | null;
}

function parse(url: string): URL | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** YouTube link -> embed URL, or null when the link is not a usable YouTube link. */
export function youtubeEmbed(url: string): string | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.replace(/^www\.|^m\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(?:live|embed|shorts)\/([^/?#]+)/);
      if (m) id = m[1];
      const ch = u.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{20,})(?:\/live)?\/?$/);
      if (ch) return `https://www.youtube.com/embed/live_stream?channel=${ch[1]}`;
      if (u.pathname === "/embed/live_stream" && u.searchParams.get("channel")) {
        return `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(u.searchParams.get("channel")!)}`;
      }
    }
  }
  return id && YT_ID.test(id) ? `https://www.youtube.com/embed/${id}` : null;
}

export function facebookEmbed(url: string): string | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.replace(/^www\.|^m\.|^web\./, "");
  if (host === "facebook.com" && u.pathname.startsWith("/plugins/video.php")) return u.toString();
  if (host !== "facebook.com" && host !== "fb.watch") return null;
  return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(u.toString())}&show_text=false`;
}

/** Jitsi: a full meeting link, or a room name on meet.jit.si. */
export function jitsiEmbed(urlOrRoom: string): string | null {
  const v = urlOrRoom.trim();
  if (!v) return null;
  if (/^[A-Za-z0-9_-]{3,100}$/.test(v)) return `https://meet.jit.si/${v}`;
  const u = parse(v);
  if (!u) return null;
  const room = u.pathname.replace(/^\/+/, "").split("/")[0];
  return room && /^[A-Za-z0-9_-]{3,100}$/.test(room) ? `https://${u.hostname}/${room}` : null;
}

export function embedUrl(provider: StreamProvider | null | undefined, url: string | null | undefined, jitsiRoom?: string | null): string | null {
  switch (provider) {
    case "youtube": return url ? youtubeEmbed(url) : null;
    case "facebook": return url ? facebookEmbed(url) : null;
    case "jitsi": return jitsiEmbed(jitsiRoom || url || "");
    case "custom": return url && parse(url) ? parse(url)!.toString() : null;
    default: return null;
  }
}

/** Plain-language problem with a stream link, or null when it can be embedded. */
export function streamLinkProblem(provider: StreamProvider, url: string): string | null {
  if (!url.trim()) return provider === "jitsi" ? "Enter the meeting link or room name." : "Enter the stream link.";
  if (provider !== "jitsi" && !parse(url)) return "The link must start with https://";
  if (embedUrl(provider, url)) return null;
  const label = PROVIDERS.find(p => p.value === provider)?.label ?? "this provider";
  return `That does not look like a ${label} link we can show in the app.`;
}

/** Which streams a screen should list under each heading. */
export function groupStreams(streams: LivestreamSchedule[], now = new Date()) {
  const live = streams.filter(s => s.status === "live");
  const upcoming = streams
    .filter(s => s.status === "scheduled")
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const past = streams
    .filter(s => s.status === "completed" || s.status === "cancelled" || (s.status === "scheduled" && new Date(s.start_time).getTime() < now.getTime() - 24 * 3600 * 1000))
    .sort((a, b) => b.start_time.localeCompare(a.start_time));
  return { live, upcoming: upcoming.filter(s => !past.includes(s)), past };
}
