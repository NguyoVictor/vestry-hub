// Start Canva sign-in for Graphics Studio (rebuilt 12 Dec 2026). verify_jwt = true.
// Active staff of a church only. POST { redirect_origin } (the app's own origin, which
// must be listed in CANVA_REDIRECT_ORIGINS). The state is random and single use; the PKCE
// verifier never leaves the server (canva_begin_oauth, 20261212140000).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { canvaRedirectFor, pkceChallenge, randomToken, sha256Hex } from "../_shared/canva.ts";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const SCOPES = ["design:meta:read", "design:content:read", "design:content:write", "asset:read", "asset:write", "profile:read"].join(" ");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const { data: auth } = await db.auth.getUser(token);
    if (!auth?.user) return json({ error: "unauthorized" }, 401);
    const { data: actor } = await db.from("users").select("tenant_id, status, role").eq("id", auth.user.id).maybeSingle();
    if (!actor?.tenant_id || actor.status !== "active" || actor.role === "member") return json({ error: "forbidden" }, 403);

    const clientId = Deno.env.get("CANVA_CLIENT_ID");
    if (!clientId || !Deno.env.get("CANVA_CLIENT_SECRET")) return json({ error: "canva_not_configured" }, 503);
    const body = await req.json().catch(() => ({}));
    const redirectUri = canvaRedirectFor(body?.redirect_origin);
    if (!redirectUri) return json({ error: "redirect_not_allowed", message: "Canva sign-in is not set up for this address." }, 400);

    const state = randomToken();
    const verifier = randomToken(48);
    const { error } = await db.rpc("canva_begin_oauth", {
      p_state_hash: await sha256Hex(state), p_tenant_id: String(actor.tenant_id), p_user_id: auth.user.id,
      p_code_verifier: verifier, p_redirect_uri: redirectUri,
    });
    if (error) { console.error("canva-oauth: begin failed", error.code); return json({ error: "server_error" }, 500); }

    const url = new URL("https://www.canva.com/api/oauth/authorize");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", await pkceChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    return json({ authUrl: url.toString() });
  } catch (e) {
    console.error("canva-oauth failed", e instanceof Error ? e.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
});
