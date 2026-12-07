import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Livestream rules (20261207110000) and the rebuilt pages (Finding 16, 7 Dec).
const file = fs.readdirSync("supabase/migrations").find((f) => f.includes("livestream_rules"));
const sql = file ? fs.readFileSync(path.join("supabase/migrations", file), "utf8") : "";
const code = sql.replace(/--.*$/gm, "");
const read = (p) => fs.readFileSync(p, "utf8");

test("all old livestream policies are dropped; none open to everyone", () => {
  assert.ok(sql, "livestream_rules migration missing");
  assert.match(code, /execute format\('drop policy %I on %I\.%I'/);
  assert.doesNotMatch(code, /using \(true\)/i);
  assert.doesNotMatch(code, /with check \(true\)/i);
});

test("staff writes need Media write access; members only read published streams", () => {
  assert.match(code, /for insert to authenticated with check \(private\.can_write_media\(tenant_id::text\)\)/);
  const m = code.slice(code.indexOf("create policy livestream_schedules_member_read"));
  assert.match(m.slice(0, 250), /is_published and status <> 'cancelled' and private\.current_member_id\(tenant_id\) is not null/);
});

test("chat author cannot be chosen by the caller; chat only while live", () => {
  const trg = code.slice(code.indexOf("function private.livestream_chat_author"));
  assert.match(trg.slice(0, 1500), /new\.author_name :=/);
  assert.match(trg.slice(0, 1500), /new\.member_id :=/);
  const ins = code.slice(code.indexOf("create policy livestream_chat_member_insert"));
  assert.match(ins.slice(0, 250), /livestream_chat_open/);
  assert.match(code, /revoke update on public\.livestream_chat_messages from anon/);
});

test("viewer and prayer RPCs run as owner with a fixed search path and limits", () => {
  for (const fn of ["livestream_heartbeat", "livestream_submit_prayer"]) {
    const body = code.slice(code.indexOf(`function public.${fn}`));
    assert.match(body.slice(0, 400), /security definer\s+set search_path = ''/, fn);
  }
  assert.match(code, /between 3 and 2000|< 3|> 2000/);
  assert.match(code, /interval '10 minutes'/);
  assert.match(code, /revoke insert, update, delete on public\.livestream_viewers from anon, authenticated/);
});

test("old pages are gone and routes use the rebuilt pages", () => {
  for (const p of ["src/pages/Livestreaming.tsx", "src/pages/member/MemberWatchLive.tsx", "src/pages/member/MemberLivestreaming.tsx", "src/pages/media/Livestreaming.tsx"]) {
    assert.ok(!fs.existsSync(p), `${p} should be removed`);
  }
  const app = read("src/App.tsx");
  assert.match(app, /pages\/livestream\/LivestreamAdmin/);
  assert.match(app, /path="\/member\/watch-live" element={<Suspense fallback={<Fallback \/>}><MemberLivePage/);
  const admin = read("src/pages/livestream/LivestreamAdmin.tsx");
  assert.doesNotMatch(admin, /next iteration|Math\.random|error\.message/);
  assert.match(read("src/config/launchFlags.ts"), /\["\/member\/watch-live", "livestream"\]/);
});
