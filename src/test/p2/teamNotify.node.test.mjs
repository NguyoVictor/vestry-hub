import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 12 Dec: team notifications were open to anyone and emailed whatever the browser sent.
const FNS = ["legal-signature-notify", "data-download-request", "website-consultation"];
const src = (fn) => fs.readFileSync(`supabase/functions/${fn}/index.ts`, "utf8");
const shared = fs.readFileSync("supabase/functions/_shared/team-notify.ts", "utf8");

test("every team notification signs in church staff through the shared module", () => {
  for (const fn of FNS) {
    const s = src(fn);
    assert.match(s, /from "\.\.\/_shared\/team-notify\.ts"/, fn);
    assert.match(s, /await requireChurchStaff\(req, db, body\?\.tenantId/, fn);
    assert.doesNotMatch(s, /api\.resend\.com|RESEND_API_KEY/, fn); // only the shared module sends
    assert.doesNotMatch(s, /@gmail\.com|vestry\.app/, fn); // no hard-coded recipient or unverified sender
  }
  assert.match(src("legal-signature-notify"), /ADMIN_ROLES/);
  assert.match(src("data-download-request"), /ADMIN_ROLES/);
});

test("legal and data requests take details from the database, not the request body", () => {
  for (const field of ["agreementName", "signerName", "signerEmail", "signedAt", "ipAddress"]) assert.doesNotMatch(src("legal-signature-notify"), new RegExp(`body\\?*\\.${field}`));
  for (const field of ["churchName", "adminName", "adminEmail", "adminPhone"]) assert.doesNotMatch(src("data-download-request"), new RegExp(`body\\?*\\.${field}`));
  assert.match(src("legal-signature-notify"), /from\("legal_signatures"\)/);
});

test("the shared sender escapes values, uses the verified sender and a configured recipient", () => {
  assert.match(shared, /escapeHtml\(/);
  assert.match(shared, /senderFrom\("Vestry Hub"\)/);
  assert.match(shared, /Deno\.env\.get\("VESTRY_TEAM_EMAIL"\)/);
  assert.match(shared, /actor\.serviceRole/); // a service key is not a person
});
