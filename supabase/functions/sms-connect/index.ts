// Connect a church's OWN Sozuri account for SMS (12 Dec 2026; one account per church).
// verify_jwt = true. Caller: an active church admin of that church, or the platform admin.
//   POST { action: "connect", tenant_id, project, api_key, sender_id, message_type, signing_secret? }
//     → key and project checked with Sozuri (authtest, sends nothing), key stored in Vault;
//       returns the church's delivery-report URL to paste into Sozuri → Manage API → Callback URLs.
//   POST { action: "update", tenant_id, sender_id?, message_type?, signing_secret? } → keeps the saved key.
//   POST { action: "disconnect", tenant_id } → key and signing secret deleted.
// Keys are never logged or returned.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { churchSmsCreds, sozuriAuthTest } from "../_shared/sozuri.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Content-Type": "application/json",
};
const reply = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers });
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const bearer = /^Bearer\s+([^\s]+)$/i.exec(req.headers.get("Authorization")?.trim() ?? "");
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply({ error: "server_configuration_error" }, 500);
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: auth, error: authError } = await db.auth.getUser(bearer[1]);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const tenantId = typeof body?.tenant_id === "string" ? body.tenant_id : "";
  const action = String(body?.action ?? "");
  if (!tenantId) return reply({ error: "tenant_id required" }, 400);

  const { data: actor } = await db.from("users").select("id, tenant_id, role, status, is_super_admin").eq("id", auth.user.id).maybeSingle();
  const isPlatform = !!actor?.is_super_admin && actor?.status === "active";
  const isChurchAdmin = !!actor && actor.status === "active" && actor.tenant_id === tenantId
    && ["super_admin", "church_admin"].includes(String(actor.role ?? "").toLowerCase());
  if (!isPlatform && !isChurchAdmin) return reply({ error: "Only an administrator of this church can change SMS settings." }, 403);

  const reportUrl = `${url}/functions/v1/sozuri-delivery-webhook?church=${encodeURIComponent(tenantId)}`;

  if (action === "disconnect") {
    const { error } = await db.rpc("sms_clear_credentials", { p_tenant_id: tenantId });
    if (error) { console.error("sms-connect: clear failed", error.code); return reply({ error: "Could not disconnect." }, 500); }
    return reply({ ok: true, connected: false });
  }
  if (action !== "connect" && action !== "update") return reply({ error: "unknown action" }, 400);

  const saved = action === "update" ? await churchSmsCreds(db, tenantId) : null;
  if (action === "update" && !saved) return reply({ error: "SMS is not connected for this church." }, 409);

  const project = action === "update" ? saved!.project : clean(body?.project, 120);
  const apiKey = action === "update" ? saved!.api_key : clean(body?.api_key, 400);
  const senderId = clean(body?.sender_id, 11) || saved?.sender_id || "";
  const messageType = body?.message_type === "promotional" || body?.message_type === "transactional"
    ? body.message_type : (saved?.message_type ?? "transactional");
  const signing = clean(body?.signing_secret, 200);

  if (!project || !apiKey || !senderId) return reply({ error: "Project name, API key and sender name are all required." }, 400);
  if (!/^[A-Za-z0-9 .&'-]{1,11}$/.test(senderId)) return reply({ error: "The sender name must be 1 to 11 letters or numbers, exactly as approved on Sozuri." }, 400);
  if (signing && !/^szs_[A-Za-z0-9]{16,}$/.test(signing)) return reply({ error: "The signing secret starts with szs_. Copy it from Sozuri → Manage API → Callback URLs." }, 400);

  if (action === "connect") {
    const check = await sozuriAuthTest(project, apiKey);
    if (check === "rejected") return reply({ error: "Sozuri did not accept this API key and project name. Check both on your Sozuri dashboard." }, 400);
    if (check === "unreachable") return reply({ error: "Could not reach Sozuri to check the key. Try again shortly." }, 502);
  }

  const { error } = await db.rpc("sms_store_credentials", {
    p_tenant_id: tenantId, p_project: project, p_api_key: apiKey, p_sender_id: senderId,
    p_message_type: messageType, p_signing_secret: signing, p_actor: auth.user.id,
  });
  if (error) { console.error("sms-connect: store failed", error.code); return reply({ error: "Could not save the SMS settings." }, 500); }
  return reply({ ok: true, connected: true, delivery_report_url: reportUrl });
});
