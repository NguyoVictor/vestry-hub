// Notifications to the Vestry team (12 Dec 2026): legal signatures, data download
// requests, website consultations. Shared so every sender:
//   - is a signed-in, active member of staff of the church named in the request;
//   - reads church and person details from the database, not from the browser;
//   - escapes everything placed in the email;
//   - sends from the verified sender to VESTRY_TEAM_EMAIL (a function secret),
//     never to an address the browser chooses.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { authorizeTenantActor } from "./authorize-tenant-actor.ts";
import { buildBrandedEmail } from "./branded-email.ts";
import { escapeHtml, senderFrom } from "./message-allowance.ts";

export const ADMIN_ROLES = ["church_admin", "admin", "super_admin"] as const;

export const teamCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export class NotifyError extends Error {
  constructor(public code: string, public status: number, message?: string) {
    super(message ?? code);
  }
}

export function teamJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...teamCors, "Content-Type": "application/json" } });
}

export function teamErrorResponse(fn: string, err: unknown): Response {
  if (err instanceof NotifyError) return teamJson({ error: err.code, message: err.message }, err.status);
  console.error(`${fn}:`, err instanceof Error ? err.message : err);
  return teamJson({ error: "server_error", message: "Something went wrong. Please try again." }, 500);
}

/** The signed-in person must be active staff (optionally an admin) of this church. */
export async function requireChurchStaff(
  req: Request,
  db: SupabaseClient,
  tenantId: unknown,
  roles?: readonly string[],
): Promise<{ userId: string; tenant: { id: string; name: string } ; person: { name: string; email: string; phone: string } }> {
  if (typeof tenantId !== "string" || !tenantId.trim()) throw new NotifyError("tenant_required", 400);
  let userId: string | null = null;
  try {
    const actor = await authorizeTenantActor(req, db, tenantId, roles);
    if (actor.serviceRole || !actor.userId) throw new Error("forbidden");
    userId = actor.userId;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    throw msg === "unauthorized" ? new NotifyError("unauthorized", 401) : new NotifyError("forbidden", 403);
  }
  const [{ data: tenant }, { data: user }] = await Promise.all([
    db.from("tenants").select("id, name").eq("id", tenantId).maybeSingle(),
    db.from("users").select("first_name, last_name, email, phone").eq("id", userId).maybeSingle(),
  ]);
  if (!tenant) throw new NotifyError("not_found", 404);
  const name = `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim();
  return {
    userId,
    tenant: { id: String(tenant.id), name: String(tenant.name ?? "") },
    person: { name, email: String(user?.email ?? ""), phone: String(user?.phone ?? "") },
  };
}

/** Plain text, trimmed and capped; for values a person typed. */
export function clip(v: unknown, max: number): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** A two-column details table, every value escaped. */
export function detailsTable(rows: [string, unknown][]): string {
  const cell = "padding:8px;border:1px solid #e2e8f0;";
  return `<table style="border-collapse:collapse;width:100%;font-size:14px;">${rows
    .map(([k, v]) => `<tr><td style="${cell}font-weight:600;background:#f8fafc;">${escapeHtml(k)}</td><td style="${cell}">${escapeHtml(v === "" || v == null ? "—" : v)}</td></tr>`)
    .join("")}</table>`;
}

/** Sends one email to the Vestry team. Throws NotifyError when it cannot be sent. */
export async function notifyTeam(db: SupabaseClient, opts: { subject: string; bodyHtml: string; replyTo?: string }): Promise<void> {
  const key = Deno.env.get("RESEND_API_KEY");
  const to = (Deno.env.get("VESTRY_TEAM_EMAIL") || "").trim();
  if (!key || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new NotifyError("email_not_configured", 503, "Email is not set up yet.");
  const subject = opts.subject.replace(/[\r\n]/g, " ").slice(0, 200);
  const html = await buildBrandedEmail({ tenantId: "admin", churchName: "Vestry Hub", subject, bodyHtml: opts.bodyHtml, supabaseClient: db });
  const replyTo = opts.replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(opts.replyTo) ? opts.replyTo : undefined;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: senderFrom("Vestry Hub"), to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!res.ok) {
    console.error("notifyTeam: provider", res.status);
    throw new NotifyError("email_failed", 502, "The email could not be sent. Please try again.");
  }
}
