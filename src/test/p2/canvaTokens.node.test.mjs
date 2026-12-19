// 19 Dec 2026: Canva connect never saved because the code and the staging table disagreed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261219120000_canva_tokens_match_code.sql", "utf8");
const callback = readFileSync("supabase/functions/canva-callback/index.ts", "utf8");
const api = readFileSync("supabase/functions/canva-api/index.ts", "utf8");
const page = readFileSync("src/pages/auth/CanvaCallback.tsx", "utf8");

test("the migration adds every column the Canva functions use", () => {
  for (const col of ["canva_user_id", "canva_user_name", "canva_user_email"]) {
    assert.match(migration, new RegExp(`add column if not exists ${col}`));
  }
  assert.match(migration, /unique \(tenant_id\)/);
  assert.match(migration, /interval '30 minutes'/);
});

test("the callback saves who connected and upserts one connection per church", () => {
  assert.match(callback, /user_id: auth\.user\.id/);
  assert.match(callback, /onConflict: "tenant_id"/);
});

test("a failed token read is reported, not shown as 'not connected'", () => {
  assert.match(api, /if\(rowError\)/);
});

test("an expired sign-in gets its own message", () => {
  assert.match(page, /invalid_state/);
  assert.match(page, /error=\$\{reason === "invalid_state" \? "expired"/);
});
