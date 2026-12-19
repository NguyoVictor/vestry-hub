// Finish Canva sign-in (rebuilt 12 Dec 2026). verify_jwt = true. Called by the app's
// /auth/canva/callback page: POST { code, state }. The state must have been issued to
// this same signed-in person within 30 minutes and is used once (canva_take_oauth_state).
// Tokens go to canva_tokens, which browsers cannot read.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { sha256Hex } from "../_shared/canva.ts";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const { data: auth } = await db.auth.getUser(token);
    if (!auth?.user) return json({ error: "unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const code = typeof body?.code === "string" ? body.code.slice(0, 2000) : "";
    const state = typeof body?.state === "string" ? body.state.slice(0, 200) : "";
    if (!code || !state) return json({ error: "missing_params" }, 400);

    const { data: pending } = await db.rpc("canva_take_oauth_state", { p_state_hash: await sha256Hex(state), p_user_id: auth.user.id });
    if (!pending) return json({ error: "invalid_state", message: "This Canva sign-in link has expired. Please try again." }, 400);
    const { tenant_id: tenantId, code_verifier: verifier, redirect_uri: redirectUri } = pending as { tenant_id: string; code_verifier: string; redirect_uri: string };

    const { data: actor } = await db.from("users").select("tenant_id, status, role").eq("id", auth.user.id).maybeSingle();
    if (!actor || String(actor.tenant_id) !== tenantId || actor.status !== "active" || actor.role === "member") return json({ error: "forbidden" }, 403);

    const clientId = Deno.env.get("CANVA_CLIENT_ID"), clientSecret = Deno.env.get("CANVA_CLIENT_SECRET");
    if (!clientId || !clientSecret) return json({ error: "canva_not_configured" }, 503);
    const res = await fetch("https://api.canva.com/rest/v1/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri }),
    });
    if (!res.ok) { console.error("canva-callback: token exchange failed", res.status); return json({ error: "token_exchange_failed" }, 502); }
    const t = await res.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!t.access_token || !t.refresh_token) return json({ error: "token_exchange_failed" }, 502);

    let profile: { id?: string; display_name?: string } = {};
    const me = await fetch("https://api.canva.com/rest/v1/users/me", { headers: { Authorization: `Bearer ${t.access_token}` } });
    if (me.ok) { const p = await me.json().catch(() => ({})); profile = { id: p?.team_user?.user_id ?? p?.id, display_name: p?.display_name }; }
    const prof = await fetch("https://api.canva.com/rest/v1/users/me/profile", { headers: { Authorization: `Bearer ${t.access_token}` } });
    if (prof.ok) { const p = await prof.json().catch(() => ({})); profile.display_name = p?.profile?.display_name ?? profile.display_name; }

    const { error } = await db.from("canva_tokens").upsert({
      tenant_id: tenantId, user_id: auth.user.id, access_token: t.access_token, refresh_token: t.refresh_token,
      expires_at: new Date(Date.now() + (Number(t.expires_in) || 3600) * 1000).toISOString(),
      canva_user_id: String(profile.id ?? "unknown"), canva_user_name: profile.display_name ?? null, canva_user_email: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "tenant_id" });
    if (error) { console.error("canva-callback: store failed", error.code); return json({ error: "database_error" }, 500); }
    return json({ ok: true });
  } catch (e) {
    console.error("canva-callback failed", e instanceof Error ? e.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
});
