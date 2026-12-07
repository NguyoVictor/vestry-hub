import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Sermon engagement rules (20261207090000) and member media pages (7 Dec).
const file = fs.readdirSync("supabase/migrations").find((f) => f.includes("sermon_engagement_rules"));
const sql = file ? fs.readFileSync(path.join("supabase/migrations", file), "utf8") : "";
const read = (p) => fs.readFileSync(p, "utf8");
const code = sql.replace(/--.*$/gm, "");

test("the open reaction rules are dropped and not recreated", () => {
  assert.ok(sql, "sermon_engagement_rules migration missing");
  assert.match(sql, /drop policy if exists "Anyone can view reactions"/);
  assert.match(sql, /drop policy if exists "Anyone can insert reactions"/);
  assert.doesNotMatch(code, /using \(true\)/i);
  assert.doesNotMatch(code, /create policy "Anyone/);
});

test("reactions and views: own member only, published sermons only", () => {
  const insert = sql.slice(sql.indexOf("create policy sermon_reactions_own_insert"));
  assert.match(insert.slice(0, 300), /is_own_member\(member_id, tenant_id\) and private\.sermon_is_published/);
  const views = sql.slice(sql.indexOf("create policy sermon_views_record"));
  assert.match(views.slice(0, 300), /sermon_is_published\(sermon_id, tenant_id\)/);
  assert.match(views.slice(0, 300), /member_id is null or private\.is_own_member/);
  // Staff checks are never evaluated for portal (anon) sessions.
  const anonRead = sql.slice(sql.indexOf("create policy sermon_reactions_member_read"));
  assert.match(anonRead.slice(0, 200), /to anon\s+using \(private\.is_church_member\(tenant_id\)\);/);
});

test("the view counter runs as owner with a fixed search path", () => {
  const fn = sql.slice(sql.indexOf("function public.increment_sermon_view_count"));
  assert.match(fn.slice(0, 300), /security definer\s+set search_path = ''/);
});

test("member album pages use the real cover column and report errors", () => {
  const list = read("src/pages/member/MemberChurchMedia.tsx");
  assert.doesNotMatch(list, /cover_url\b/);
  assert.match(list, /album\.cover_photo_url/);
  assert.match(list, /a\.visibility === "members"/);
  const detail = read("src/pages/member/MemberAlbumDetail.tsx");
  assert.match(detail, /\.eq\("tenant_id", member\.churchId\)\.maybeSingle\(\)/);
});

test("member bookmarks and notes do not show success when saving fails", () => {
  for (const f of ["src/pages/member/MemberSermonDetailRevamped.tsx", "src/pages/member/MemberSermonsRevamped.tsx"]) {
    const s = read(f);
    assert.match(s, /Could not update your bookmark/, f);
    assert.doesNotMatch(s, /\n\s+await supabase\.from\('sermon_bookmarks'\)\.insert/, f);
  }
  assert.match(read("src/pages/member/MemberSermonDetailRevamped.tsx"), /Your notes were not saved/);
});
