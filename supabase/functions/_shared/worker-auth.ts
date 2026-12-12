// Scheduled (pg_cron) calls carry a random worker token from Vault in
// x-vestry-worker-token; only its SHA-256 hash is stored, in internal_worker_auth
// (20260930113323). Shared by the email queue worker and email automations (12 Dec 2026).
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isScheduledWorker(req: Request, serviceClient: SupabaseClient): Promise<boolean> {
  const token = (req.headers.get("x-vestry-worker-token") || "").trim();
  if (token.length < 40) return false;
  const { data, error } = await serviceClient
    .from("internal_worker_auth")
    .select("worker_name")
    .eq("worker_name", "communication_queue")
    .eq("token_hash", await sha256Hex(token))
    .maybeSingle();
  return !error && Boolean(data);
}
