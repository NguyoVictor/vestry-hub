// Sozuri SMS (12 Dec 2026), one Sozuri account per church. Docs: https://sozuri.net/docs
//   send:     POST /api/v2/messaging  (Bearer key; project, from, to, message, type)
//   check:    GET  /api/v1/messaging/authtest?project=…  (sends nothing)
//   reports:  POST to our webhook, signed X-Sozuri-Signature: t=<unix>,v1=<hex HMAC-SHA256(t + "." + raw body)>
// Keys come from Vault through sms_credentials_for_tenant and are never logged or returned.
// A minimal client shape (not the jsr import) so the app's type check, which also
// reads this file through src/test/p1/sozuri.test.ts, can resolve it.
type RpcClient = { rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };

const BASE = "https://sozuri.net/api";

export type SozuriCreds = { project: string; api_key: string; sender_id: string; message_type: "transactional" | "promotional" };

export async function churchSmsCreds(db: RpcClient, tenantId: string): Promise<SozuriCreds | null> {
  const { data, error } = await db.rpc("sms_credentials_for_tenant", { p_tenant_id: tenantId });
  if (error || !data || typeof data !== "object") return null;
  const c = data as Partial<SozuriCreds>;
  return c.project && c.api_key && c.sender_id ? (c as SozuriCreds) : null;
}

/** Kenyan mobile number as 2547XXXXXXXX / 2541XXXXXXXX, or "" when it cannot be one. */
export function kenyanMobile(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0") && d.length === 10) d = "254" + d.slice(1);
  else if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  return /^254[17]\d{8}$/.test(d) ? d : "";
}

/** Characters Sozuri accepts; anything else would be removed by Sozuri anyway. */
export function smsText(raw: unknown, max = 918): string {
  return String(raw ?? "")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")
    .replace(/[^A-Za-z0-9 \n\-/{}^|()+<>[\]$"':;.=,&@*#!%?_]/g, "")
    .slice(0, max);
}

/** Checks the key and project without sending anything. */
export async function sozuriAuthTest(project: string, apiKey: string): Promise<"ok" | "rejected" | "unreachable"> {
  try {
    const res = await fetch(`${BASE}/v1/messaging/authtest?project=${encodeURIComponent(project)}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
    if (res.status === 200) return "ok";
    if (res.status === 401 || res.status === 404 || res.status === 422) return "rejected";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

export type SendResult =
  | { ok: true; messageId: string | null; status: string }
  | { ok: false; transient: boolean; reason: string };

/**
 * Sends one message to one number. The idempotency key (one per recipient row) makes a
 * retry after a timeout safe: Sozuri does not send the same request twice.
 */
export async function sozuriSend(creds: SozuriCreds, to: string, message: string, idempotencyKey: string): Promise<SendResult> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/v2/messaging`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.api_key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ project: creds.project, from: creds.sender_id, to, message, type: creds.message_type, campaign: "vestry" }),
    });
  } catch {
    return { ok: false, transient: true, reason: "provider_unreachable" };
  }
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (res.status === 429 || res.status >= 500 || res.status === 409) return { ok: false, transient: true, reason: `provider_${res.status}` };
  if (!res.ok) return { ok: false, transient: false, reason: String(body.error_code ?? `provider_${res.status}`).slice(0, 120) };

  // HTTP 200 refusals: messageData.message starts with "Error." (balance, sender name, …).
  const note = String((body.messageData as { message?: unknown } | undefined)?.message ?? "");
  const first = Array.isArray(body.recipients) ? body.recipients[0] as Record<string, unknown> : undefined;
  if (!first) {
    const transient = /temporary/i.test(note);
    return { ok: false, transient, reason: (note || "not_sent").slice(0, 200) };
  }
  const status = String(first.status ?? "");
  if (status === "accepted" || status === "scheduled" || status === "sent") {
    return { ok: true, messageId: typeof first.messageId === "string" ? first.messageId : null, status };
  }
  return { ok: false, transient: false, reason: status || "not_sent" };
}

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** X-Sozuri-Signature check over the raw body; rejects reports older or newer than 5 minutes. */
export async function verifySozuriSignature(header: string | null, rawBody: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const v1 = String(parts.v1 ?? "");
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300 || !/^[0-9a-f]{64}$/.test(v1)) return false;
  return safeEqual(await hmacHex(secret, `${parts.t}.${rawBody}`), v1);
}

/** {{first_name}} and friends for one recipient, then cleaned for Sozuri. */
export function personalise(template: string, r: { name?: string; first_name?: string; last_name?: string }, churchName: string): string {
  const first = r.first_name || r.name?.split(" ")[0] || "Friend";
  const last = r.last_name || r.name?.split(" ").slice(1).join(" ") || "";
  const full = r.name || `${first} ${last}`.trim();
  return smsText(template
    .replace(/\{\{first_name\}\}/g, first).replace(/\{\{last_name\}\}/g, last)
    .replace(/\{\{full_name\}\}/g, full).replace(/\{\{member_name\}\}/g, full)
    .replace(/\{\{church_name\}\}/g, churchName));
}

/** Sozuri delivery-report status → our recipient status. */
export function deliveryStatus(raw: unknown): "delivered" | "failed" | "sent" {
  const s = String(raw ?? "").toLowerCase();
  if (s === "success" || s === "delivered") return "delivered";
  if (!s || s === "sent" || s === "pending" || s === "buffered") return "sent";
  return "failed";
}
