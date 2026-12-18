import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// 12 Dec 2026: member sessions are stored as "sha256:<hex>" (member-login), so the raw
// token from the browser must be hashed before it can match; before this, no member could
// register a device. Tokens and device types are also bounded.
async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
const DEVICE_TYPES = new Set(["web", "android", "ios"]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const { tenant_id, user_id, token, device_type = "web", member_session_token } = await req.json();
    if (!tenant_id || !user_id || !token) return json({ error: "missing_fields" }, 400);
    if (String(token).length > 4096 || !DEVICE_TYPES.has(String(device_type))) return json({ error: "invalid_fields" }, 400);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    let authorized = false;
    // 18 Dec 2026: log why a device was refused (reason code only, no tokens or emails).
    let refusal = "";
    if (member_session_token) {
      const { data: session } = await supabase.from("member_sessions").select("member_id, tenant_id, expires_at").eq("member_id", String(user_id)).eq("tenant_id", String(tenant_id)).eq("session_token", await hashSessionToken(String(member_session_token))).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (session) {
        // Finding 1 (as member-login and member-session-context): members.status /
        // membership_status must NOT block a valid member; the provisioned portal
        // link does. 18 Dec 2026: an "inactive" member who could sign in was refused here.
        const [{ data: member }, { data: link }] = await Promise.all([
          supabase.from("members").select("id").eq("id", String(user_id)).eq("tenant_id", String(tenant_id)).maybeSingle(),
          supabase.from("member_auth_memberships").select("member_id").eq("member_id", String(user_id)).eq("tenant_id", String(tenant_id)).maybeSingle(),
        ]);
        authorized = Boolean(member && link);
        if (!authorized) refusal = !member ? "member_not_found" : "no_portal_link_in_church";
      } else {
        refusal = "member_session_not_found";
      }
    } else {
      const authHeader = req.headers.get("Authorization") || req.headers.get("authorization") || "";
      const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (jwt) {
        const { data } = await supabase.auth.getUser(jwt);
        if (data.user) {
          const { data: actor } = await supabase.from("users").select("id, tenant_id, status").eq("id", data.user.id).eq("tenant_id", String(tenant_id)).eq("status", "active").maybeSingle();
          authorized = Boolean(actor && String(actor.id) === String(user_id));
          if (!authorized) refusal = actor ? "staff_user_mismatch" : "staff_not_active_in_church";
        } else {
          refusal = "no_member_session_and_jwt_not_a_user";
        }
      } else {
        refusal = "no_member_session_and_no_jwt";
      }
    }
    if (!authorized) {
      console.warn("register-device-token refused", refusal || "unknown");
      return json({ error: "unauthorized" }, 401);
    }
    const { error } = await supabase.from("device_tokens").upsert({ user_id: String(user_id), tenant_id: String(tenant_id), token: String(token), device_type: String(device_type), user_agent: req.headers.get("user-agent"), last_used_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: "user_id,token" });
    if (error) { console.error("register-device-token failed", error.message); return json({ error: "registration_failed" }, 500); }
    return json({ ok: true });
  } catch (error) { console.error("register-device-token failed", error instanceof Error ? error.message : "unknown_error"); return json({ error: "server_error" }, 500); }
});
