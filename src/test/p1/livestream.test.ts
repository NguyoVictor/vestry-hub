import { describe, expect, it } from "vitest";
import { embedUrl, facebookEmbed, groupStreams, jitsiEmbed, streamLinkProblem, youtubeEmbed, type LivestreamSchedule } from "@/lib/livestream";

describe("livestream links", () => {
  it("turns YouTube links into embed links", () => {
    expect(youtubeEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(youtubeEmbed("https://youtu.be/dQw4w9WgXcQ?t=3")).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(youtubeEmbed("https://youtube.com/live/dQw4w9WgXcQ?feature=share")).toBe("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(youtubeEmbed("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv/live")).toBe("https://www.youtube.com/embed/live_stream?channel=UCabcdefghijklmnopqrstuv");
  });
  it("refuses links that are not YouTube, not https, or malformed", () => {
    expect(youtubeEmbed("http://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(youtubeEmbed("https://evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(youtubeEmbed("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(youtubeEmbed("javascript:alert(1)")).toBeNull();
  });
  it("builds Facebook and Jitsi embeds", () => {
    expect(facebookEmbed("https://www.facebook.com/church/videos/123")).toBe(
      "https://www.facebook.com/plugins/video.php?href=" + encodeURIComponent("https://www.facebook.com/church/videos/123") + "&show_text=false");
    expect(facebookEmbed("https://facebook.evil.com/x")).toBeNull();
    expect(jitsiEmbed("SundayService")).toBe("https://meet.jit.si/SundayService");
    expect(jitsiEmbed("https://meet.example.org/Youth_Night")).toBe("https://meet.example.org/Youth_Night");
    expect(jitsiEmbed("https://meet.jit.si/")).toBeNull();
  });
  it("custom links must be https; problems are explained in plain words", () => {
    expect(embedUrl("custom", "https://stream.example.org/embed/1")).toBe("https://stream.example.org/embed/1");
    expect(embedUrl("custom", "http://stream.example.org")).toBeNull();
    expect(streamLinkProblem("youtube", "")).toBe("Enter the stream link.");
    expect(streamLinkProblem("youtube", "http://youtube.com/watch?v=dQw4w9WgXcQ")).toBe("The link must start with https://");
    expect(streamLinkProblem("youtube", "https://vimeo.com/1")).toMatch(/YouTube Live link/);
    expect(streamLinkProblem("jitsi", "Room_123")).toBeNull();
  });
});

describe("stream grouping", () => {
  const s = (id: string, status: LivestreamSchedule["status"], start: string) => ({ id, status, start_time: start }) as LivestreamSchedule;
  it("splits live, upcoming (soonest first) and past (latest first)", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const g = groupStreams([
      s("l", "live", "2026-12-07T09:00:00Z"),
      s("u2", "scheduled", "2026-12-09T09:00:00Z"),
      s("u1", "scheduled", "2026-12-08T09:00:00Z"),
      s("stale", "scheduled", "2026-12-01T09:00:00Z"),
      s("c", "completed", "2026-12-06T09:00:00Z"),
      s("x", "cancelled", "2026-12-05T09:00:00Z"),
    ], now);
    expect(g.live.map(x => x.id)).toEqual(["l"]);
    expect(g.upcoming.map(x => x.id)).toEqual(["u1", "u2"]);
    expect(g.past.map(x => x.id)).toEqual(["c", "x", "stale"]);
  });
});
