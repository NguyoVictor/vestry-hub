import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// 18 Dec 2026: a new conversation is only visible to its participants, who are
// added by a trigger after the insert, so reading it back in the same request
// (insert().select()) was refused with 403 and tapping a leader did nothing.
test("conversations are created with their own id, not read back", () => {
  for (const file of ["src/pages/member/MemberMessages.tsx", "src/pages/communications/MemberMessaging.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(src, /from\("conversations"\)\s*\.insert\([^;]*?\)\s*\.select\(/s, file);
    assert.match(src, /crypto\.randomUUID\(\)/, file);
  }
});
