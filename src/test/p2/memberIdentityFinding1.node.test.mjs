import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 18 Dec 2026, decision A (Finding 1 everywhere): member status must not block
// a member who has a portal access link.
const mig = fs.readFileSync("supabase/migrations/20261218170000_finding1_member_status_not_blocking.sql", "utf8");
const rollback = fs.readFileSync("docs/recovery/rollback/20261218_pre_finding1_member_status.sql", "utf8");
const code = (s) => s.replace(/--.*$/gm, "");

const FUNCTIONS = [
  "private.member_session_member_id",
  "private.messaging_actor_id",
  "private.messaging_actor_belongs_to_tenant",
  "private.actor_has_tenant",
  "private.get_messaging_actor_directory",
  "private.messaging_conversation_after_insert",
  "public.member_declare_gift",
];

test("every member-identity rule is replaced, with a matching rollback", () => {
  for (const fn of FUNCTIONS) {
    assert.ok(mig.includes(`CREATE OR REPLACE FUNCTION ${fn}(`), fn);
    assert.ok(rollback.includes(`CREATE OR REPLACE FUNCTION ${fn}(`), fn);
  }
  assert.equal((mig.match(/CREATE OR REPLACE FUNCTION/g) || []).length, FUNCTIONS.length);
});

test("member status and membership status no longer block members", () => {
  assert.doesNotMatch(code(mig), /'inactive'/);
  assert.doesNotMatch(code(mig), /Pending Approval/);
  assert.match(rollback, /'inactive'/);
});

test("staff accounts still need active status", () => {
  assert.match(code(mig), /u\.status\s*=\s*'active'/);
});

test("member sessions match the hashed token and need the portal link", () => {
  const fn = code(mig).split("CREATE OR REPLACE FUNCTION private.messaging_actor_id(")[0];
  assert.match(fn, /ms\.session_token='sha256:'\|\|encode\(sha256\(convert_to\(private\.member_session_token\(\),'UTF8'\)\),'hex'\)/);
  assert.match(fn, /exists \(select 1 from public\.member_auth_memberships mam where mam\.member_id=m\.id and mam\.tenant_id=m\.tenant_id\)/);
  assert.match(fn, /ms\.tenant_id=p_tenant_id/);
  assert.match(fn, /ms\.expires_at>now\(\)/);
});
