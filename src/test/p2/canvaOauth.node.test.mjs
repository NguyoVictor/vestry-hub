import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Canva sign-in (rebuilt 12 Dec 2026): the state no longer carries the church id or the
// PKCE verifier; the callback is signed in and checks the state was issued to that person.
const read = (p) => fs.readFileSync(p, "utf8");
const start = read("supabase/functions/canva-oauth/index.ts");
const finish = read("supabase/functions/canva-callback/index.ts");
const shared = read("supabase/functions/_shared/canva.ts");
const sql = read("supabase/migrations/20261212140000_canva_oauth_state.sql");
const page = read("src/pages/auth/CanvaCallback.tsx");

test("start: random single-use state, verifier kept on the server, redirect from an allowlist", () => {
  assert.match(start, /const state = randomToken\(\)/);
  assert.match(start, /canva_begin_oauth/);
  assert.match(start, /p_state_hash: await sha256Hex\(state\)/);
  assert.doesNotMatch(start, /btoa\(.*tenant_id|`\$\{.*tenant_id\}:\$\{.*[vV]erifier/);
  assert.match(start, /canvaRedirectFor\(body\?\.redirect_origin\)/);
  assert.match(shared, /CANVA_REDIRECT_ORIGINS/);
  assert.doesNotMatch(start + finish, /ENVIRONMENT/);
});

test("finish: signed in, state taken once for the same person, church taken from the state", () => {
  assert.match(finish, /auth\.getUser\(token\)/);
  assert.match(finish, /canva_take_oauth_state", \{ p_state_hash: await sha256Hex\(state\), p_user_id: auth\.user\.id \}/);
  assert.match(finish, /String\(actor\.tenant_id\) !== tenantId/);
  assert.doesNotMatch(finish, /atob\(state\)/);
  assert.match(sql, /delete from private\.canva_oauth_states where state_hash = p_state_hash returning/);
  assert.match(sql, /s\.user_id <> p_user_id/);
  assert.match(sql, /revoke all on public\.canva_tokens from anon, authenticated/);
  assert.match(page, /invoke\("canva-callback", \{ body: \{ code, state \} \}\)/);
  assert.equal(fs.existsSync("supabase/functions/canva-refresh-token"), false);
});
