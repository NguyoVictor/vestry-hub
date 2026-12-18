/**
 * Kenyan mobile number as 2547XXXXXXXX / 2541XXXXXXXX, or "" when it is not one.
 * Same rule as the server (supabase/functions/_shared/sozuri.ts), so the page
 * only accepts numbers sms-send will accept.
 */
export function kenyanMobile(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("0") && d.length === 10) d = "254" + d.slice(1);
  else if (d.length === 9 && /^[17]/.test(d)) d = "254" + d;
  return /^254[17]\d{8}$/.test(d) ? d : "";
}
