import { describe, expect, it, vi, beforeEach } from "vitest";
import { installStaleChunkReload, shouldReloadForStaleChunk } from "@/lib/chunkReload";

describe("stale page files after a deploy", () => {
  it("refreshes the first time, not again within 10 seconds", () => {
    expect(shouldReloadForStaleChunk(null, 50_000)).toBe(true);
    expect(shouldReloadForStaleChunk(45_000, 50_000)).toBe(false);
    expect(shouldReloadForStaleChunk(30_000, 50_000)).toBe(true);
    expect(shouldReloadForStaleChunk(Number.NaN, 50_000)).toBe(true);
  });

  describe("listener", () => {
    const reload = vi.fn();
    beforeEach(() => {
      reload.mockReset();
      sessionStorage.clear();
      Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
    });

    it("refreshes once on a failed page-file load and stops a loop", () => {
      installStaleChunkReload();
      const first = new Event("vite:preloadError", { cancelable: true });
      window.dispatchEvent(first);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(first.defaultPrevented).toBe(true);
      const second = new Event("vite:preloadError", { cancelable: true });
      window.dispatchEvent(second);
      expect(second.defaultPrevented).toBe(false);
    });
  });
});
