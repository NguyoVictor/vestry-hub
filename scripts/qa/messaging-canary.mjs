// Messaging canary against STAGING (xwbajophstetbnnemsyq) only.
// Replays the app's own requests: a member starts a chat with a leader,
// sends a text and an attachment, the leader reads and replies, the member
// sees the reply, and Church B can neither read nor write. Everything it
// creates is tagged QA-CANARY and deleted at the end.
// Prints PASS/FAIL lines only: no passwords, tokens, emails or ids.
//
//   node scripts/qa/messaging-canary.mjs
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

const tag = `QA-CANARY messaging ${new Date().toISOString()}`;
let adminA, convId;

try {
  // ── Sign in the three people ──────────────────────────────────────────────
  const memberAuth = await signIn("E2E_A_STAFF_EMAIL", "E2E_A_STAFF_PASSWORD");
  const adminAuth = await signIn("E2E_A_ADMIN_EMAIL", "E2E_A_ADMIN_PASSWORD");
  const adminBAuth = await signIn("E2E_B_ADMIN_EMAIL", "E2E_B_ADMIN_PASSWORD");

  // Member portal session, the way the app gets it (member-login).
  const loginRes = await clientFor(memberAuth.token).functions.invoke("member-login", {
    headers: { Authorization: `Bearer ${memberAuth.token}` }, body: { churchCode: CHURCH_A_CODE },
  });
  const login = loginRes.data;
  const memberToken = login?.sessionToken ?? login?.session?.sessionToken ?? login?.session_token;
  const tenantId = login?.member?.tenant_id ?? login?.member?.tenantId ?? login?.church?.id ?? login?.tenant?.id;
  const memberId = login?.member?.id;
  check("member portal sign-in (member-login)", Boolean(memberToken && tenantId && memberId), errText(loginRes.error) || "unexpected response shape");
  if (!memberToken) throw new Error("no member session");

  const member = clientFor(memberAuth.token, { "x-member-session": memberToken });
  adminA = clientFor(adminAuth.token);
  const adminB = clientFor(adminBAuth.token);

  // ── Member: leaders list ──────────────────────────────────────────────────
  const staffDir = await member.rpc("get_messaging_staff_directory", { p_tenant_id: tenantId });
  const leaders = Array.isArray(staffDir.data) ? staffDir.data : [];
  check("member sees the leaders list", !staffDir.error && leaders.length > 0, errText(staffDir.error));

  // ── Member: start a conversation with the admin (MemberMessages joinStaffThread) ──
  convId = crypto.randomUUID();
  const conv = await member.from("conversations").insert({
    id: convId, tenant_id: tenantId, type: "direct", is_staff_directory: false,
    staff_user_id: adminAuth.userId, name: tag, created_by: memberId, status: "open",
  });
  check("member starts a conversation with a leader", !conv.error, errText(conv.error));

  const seen = await member.from("conversations").select("id").eq("id", convId).maybeSingle();
  check("member can open the new conversation", Boolean(seen.data), errText(seen.error));

  // ── Member: send a text (exact app payload, with read-back) ────────────────
  const m1 = await member.from("messages").insert({
    tenant_id: tenantId, conversation_id: convId, sender_id: memberId, body: `${tag} hello from member`,
  }).select().single();
  check("member sends a message", !m1.error && Boolean(m1.data?.id), errText(m1.error));

  // ── Member: send an attachment ────────────────────────────────────────────
  const path = `${tenantId}/${convId}/${memberId}/${crypto.randomUUID()}-qa-canary.txt`;
  const up = await member.storage.from("message-attachments").upload(path, new Blob(["QA canary"], { type: "text/plain" }));
  check("member uploads an attachment", !up.error, errText(up.error));
  if (!up.error) {
    const m2 = await member.from("messages").insert({
      tenant_id: tenantId, conversation_id: convId, sender_id: memberId, body: "📎 qa-canary.txt",
      attachment_url: up.data.path, attachment_name: "qa-canary.txt", attachment_type: "text/plain",
    }).select().single();
    check("member sends the attachment message", !m2.error, errText(m2.error));
  }

  // ── Admin A: sees it and replies (MemberMessaging send) ────────────────────
  const aSees = await adminA.from("messages").select("id, body").eq("conversation_id", convId);
  check("Church A leader sees the member's messages", (aSees.data ?? []).length >= 1, errText(aSees.error));

  const reply = await adminA.from("messages").insert({
    tenant_id: tenantId, conversation_id: convId, sender_id: adminAuth.userId, body: `${tag} reply from leader`,
  }).select().single();
  check("Church A leader replies", !reply.error && Boolean(reply.data?.id), errText(reply.error));

  const mSees = await member.from("messages").select("id, body, sender_id").eq("conversation_id", convId);
  check("member sees the leader's reply",
    (mSees.data ?? []).some((r) => r.sender_id === adminAuth.userId), errText(mSees.error));

  // ── Church B: no read, no write ───────────────────────────────────────────
  const bConv = await adminB.from("conversations").select("id").eq("id", convId);
  const bMsgs = await adminB.from("messages").select("id").eq("conversation_id", convId);
  check("Church B cannot see the conversation or its messages",
    (bConv.data ?? []).length === 0 && (bMsgs.data ?? []).length === 0);
  const bWrite = await adminB.from("messages").insert({
    tenant_id: tenantId, conversation_id: convId, sender_id: adminBAuth.userId, body: `${tag} intruder`,
  });
  check("Church B cannot post into it", Boolean(bWrite.error));
  const bFile = await adminB.storage.from("message-attachments").download(path);
  check("Church B cannot download the attachment", Boolean(bFile.error));

  // Member cannot post as someone else.
  const spoof = await member.from("messages").insert({
    tenant_id: tenantId, conversation_id: convId, sender_id: adminAuth.userId, body: `${tag} spoof`,
  }).select("sender_id").maybeSingle();
  check("member cannot post as the leader", Boolean(spoof.error) || spoof.data?.sender_id !== adminAuth.userId);

  // ── Clean up ──────────────────────────────────────────────────────────────
  if (!up.error) await member.storage.from("message-attachments").remove([path]);
} catch (e) {
  failures++;
  console.log(`FAIL  ${String(e.message ?? e).slice(0, 160)}`);
} finally {
  if (adminA && convId) {
    const del = await adminA.from("conversations").delete().eq("id", convId).select("id");
    console.log(`${(del.data ?? []).length === 1 ? "CLEAN" : "CHECK"}  QA conversation removed: ${(del.data ?? []).length === 1}${del.error ? ` (${errText(del.error)})` : ""}`);
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}
