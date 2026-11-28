// Monthly email / SMS allowance for messages a church sends to one person
// (migration 20261128140000). Call consume BEFORE sending and refund if the
// provider refuses the message.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export type Channel = "email" | "sms";
// `error` is the sentence shown to staff (the app surfaces it); `code` is for programs.
export type AllowanceRefusal = { status: number; error: string; code: string };

export async function consumeMessageCredit(db: SupabaseClient, tenantId: string, channel: Channel, count = 1): Promise<AllowanceRefusal | null> {
  const { error } = await db.rpc("consume_message_credits", { p_tenant_id: tenantId, p_channel: channel, p_count: count });
  if (!error) return null;
  const msg = String(error.message || "");
  const what = channel === "email" ? "Email" : "SMS";
  if (msg.includes("not_in_plan")) return { status: 402, code: `${channel}_not_in_plan`, error: `${what} is not included in your church's plan.` };
  if (msg.includes("credit limit")) return { status: 402, code: `${channel}_limit_reached`, error: `This month's ${what.toLowerCase()} allowance is used up. Buy a top-up on the Billing page or wait for the monthly renewal.` };
  if (msg.includes("inactive")) return { status: 402, code: "subscription_inactive", error: "Your church's subscription needs to be renewed first." };
  console.error("consume_message_credits failed", error.code);
  return { status: 503, code: "allowance_unavailable", error: "Could not check your allowance. Please try again." };
}

export async function refundMessageCredit(db: SupabaseClient, tenantId: string, channel: Channel, count = 1): Promise<void> {
  const { error } = await db.rpc("refund_message_credits", { p_tenant_id: tenantId, p_channel: channel, p_count: count });
  if (error) console.error("refund_message_credits failed", error.code);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Same verified sender as the bulk email queue (process-email-queue). */
export function senderFrom(name: string): string {
  const clean = String(name || "Vestry Hub").replace(/[<>"\r\n]/g, "").slice(0, 80) || "Vestry Hub";
  return `${clean} <support@vestryhub.com>`;
}

/** The app's own origin (same secret as staff invitations), for links in emails. */
export function appOrigin(): string {
  const configured = (Deno.env.get("STAFF_INVITATION_REDIRECT_ORIGIN") || "").trim().replace(/\/+$/, "");
  return /^https:\/\/[a-z0-9.-]+$/i.test(configured) ? configured : "https://vestryhub.com";
}
