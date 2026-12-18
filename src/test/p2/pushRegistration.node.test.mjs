import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 12 Dec 2026: member sessions are stored hashed ("sha256:<hex>", member-login), so device
// registration must hash the browser's token before comparing.
const reg = fs.readFileSync("supabase/functions/register-device-token/index.ts", "utf8");
const login = fs.readFileSync("supabase/functions/member-login/index.ts", "utf8");

test("member device registration compares the hashed session token", () => {
  assert.match(login, /session_token: sessionTokenHash/);
  assert.match(reg, /\.eq\("session_token", await hashSessionToken\(String\(member_session_token\)\)\)/);
  assert.match(reg, /return `sha256:\$\{/);
});

test("staff registration requires their own active account in that church", () => {
  assert.match(reg, /auth\.getUser\(jwt\)/);
  assert.match(reg, /String\(actor\.id\) === String\(user_id\)/);
  assert.match(reg, /DEVICE_TYPES = new Set\(\["web", "android", "ios"\]\)/);
});

test("member device registration follows Finding 1: portal link, not member status", () => {
  assert.match(reg, /from\("member_auth_memberships"\)/);
  assert.match(reg, /authorized = Boolean\(member && link\)/);
  const code = reg.replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /membership_status/);
  assert.doesNotMatch(code, /"inactive"/);
});
