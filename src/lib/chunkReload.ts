// After a new deploy, a tab that was already open still asks for the old page files,
// which no longer exist, and the page crashed with "Something went wrong" (19 Dec 2026).
// When Vite reports such a failed load, refresh once so the tab picks up the new version.
// The time guard stops a refresh loop if the file is genuinely missing.
const KEY = "vestry:stale-chunk-reload";
const WINDOW_MS = 10_000;

export function shouldReloadForStaleChunk(lastReload: number | null, now: number): boolean {
  return lastReload === null || !Number.isFinite(lastReload) || now - lastReload > WINDOW_MS;
}

export function installStaleChunkReload(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    let last: number | null = null;
    try { const raw = sessionStorage.getItem(KEY); last = raw === null ? null : Number(raw); } catch { /* storage blocked */ }
    const now = Date.now();
    if (!shouldReloadForStaleChunk(last, now)) return; // already refreshed just now: let the error show
    try { sessionStorage.setItem(KEY, String(now)); } catch { /* storage blocked */ }
    event.preventDefault();
    window.location.reload();
  });
}
