// Canva sign-in helpers (12 Dec 2026). Redirect addresses must be listed in the function
// secret CANVA_REDIRECT_ORIGINS (comma separated, e.g. "https://vestryhub.com,http://localhost:8080")
// AND registered on the Canva app as <origin>/auth/canva/callback.
export const CANVA_CALLBACK_PATH = "/auth/canva/callback";

export function allowedCanvaOrigins(): string[] {
  return (Deno.env.get("CANVA_REDIRECT_ORIGINS") || "")
    .split(",").map((s) => s.trim().replace(/\/+$/, "")).filter((s) => /^https:\/\/[a-z0-9.-]+$|^http:\/\/localhost(:\d+)?$/i.test(s));
}

/** The redirect address for this origin, or null when it is not allowed. */
export function canvaRedirectFor(origin: unknown): string | null {
  const o = String(origin ?? "").trim().replace(/\/+$/, "");
  return allowedCanvaOrigins().includes(o) ? `${o}${CANVA_CALLBACK_PATH}` : null;
}

export function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(value: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}
