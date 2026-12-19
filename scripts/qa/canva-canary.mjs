// Canva connect canary against STAGING (xwbajophstetbnnemsyq) only (19 Dec 2026).
// Replays the app's Canva requests for Church A and Church B admins. Writes nothing
// except one short-lived sign-in state for Church A (expires in 30 minutes).
// Prints PASS/FAIL only. After a real connect: node scripts/qa/canva-canary.mjs --expect-connected
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const STAGING_REF = "xwbajophstetbnnemsyq";
const CHURCH_A_CODE = "51070F0A";
const CAPTCHA_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX"; // Turnstile test keys on staging only

function readEnv(file) {
  const out = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = { ...readEnv(".env.local"), ...readEnv(".env.e2e.local") };
const URL = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!URL || !URL.includes(STAGING_REF)) {
  console.error("Refusing to run: VITE_SUPABASE_URL is not the staging project.");
  process.exit(2);
}

let failures = 0;
const check = (name, ok, why = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && why ? `  (${why})` : ""}`);
};
const errText = (e) => (e ? `${e.code ?? ""} ${String(e.message ?? e).slice(0, 120)}`.trim() : "");

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
async function signIn(emailVar, passwordVar) {
  const c = createClient(URL, KEY, opts);
  const { data, error } = await c.auth.signInWithPassword({
    email: env[emailVar], password: env[passwordVar], options: { captchaToken: CAPTCHA_TEST_TOKEN },
  });
  if (error || !data.session) throw new Error(`sign-in failed for ${emailVar.replace(/_EMAIL$/, "")}: ${errText(error)}`);
  return { token: data.session.access_token, userId: data.user.id };
}
const clientFor = (token, extra = {}) =>
  createClient(URL, KEY, { ...opts, global: { headers: { Authorization: `Bearer ${token}`, ...extra } } });


async function call(token, fn, body) {
  const res = await fetch(`${URL}/functions/v1/${fn}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}
const expectConnected = process.argv.includes("--expect-connected");
try {
  const a = await signIn("E2E_A_ADMIN_EMAIL", "E2E_A_ADMIN_PASSWORD");
  const b = await signIn("E2E_B_ADMIN_EMAIL", "E2E_B_ADMIN_PASSWORD");

  const sa = await call(a.token, "canva-api", { action: "status" });
  check("Church A status check works (no more 400/500)", sa.status === 200 && typeof sa.data?.connected === "boolean", `status ${sa.status}`);
  const sb = await call(b.token, "canva-api", { action: "status" });
  check("Church B status check works", sb.status === 200 && typeof sb.data?.connected === "boolean", `status ${sb.status}`);
  check("Church B does not see Church A's Canva", sb.data?.connected === false);

  const start = await call(a.token, "canva-oauth", { redirect_origin: "https://vestry-hub.victornguyodev.workers.dev" });
  check("Connect button gets a Canva sign-in address", start.status === 200 && /^https:\/\/www\.canva\.com\//.test(start.data?.authUrl ?? ""), `status ${start.status}`);
  const fake = await call(a.token, "canva-callback", { code: "x", state: "not-a-real-state" });
  check("A made-up sign-in return is refused as expired/invalid", fake.status === 400 && fake.data?.error === "invalid_state", `status ${fake.status}`);
  const noAuth = await fetch(`${URL}/functions/v1/canva-api`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: "{}" });
  check("Status check refuses a signed-out caller", noAuth.status === 401, `status ${noAuth.status}`);

  if (expectConnected) {
    check("Church A shows Canva as connected", sa.data?.connected === true);
    const d = await call(a.token, "canva-api", { action: "designs" });
    check("Church A can list its Canva designs", d.status === 200 && Array.isArray(d.data?.items), `status ${d.status} ${d.data?.error ?? ""}`);
  } else {
    console.log(`INFO  Church A connected: ${sa.data?.connected}`);
  }
} catch (e) {
  failures++; console.log(`FAIL  ${String(e.message ?? e).slice(0, 160)}`);
}
console.log(failures ? `${failures} FAILED` : "ALL PASS");
process.exit(failures ? 1 : 0);
