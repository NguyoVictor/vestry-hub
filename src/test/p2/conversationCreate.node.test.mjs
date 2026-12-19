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

// 19 Dec 2026: messages has no status column; sending status:"sent" made every
// chat message fail with 400 (42703). Only send columns the table has.
const MESSAGE_COLUMNS = new Set(["id", "tenant_id", "sender_id", "recipient_id", "group_id", "body", "is_read",
  "created_at", "read_at", "conversation_id", "attachment_url", "attachment_name", "attachment_type", "reply_to_id"]);

test("chat messages only send columns the messages table has", () => {
  for (const file of ["src/pages/member/MemberMessages.tsx", "src/pages/communications/MemberMessaging.tsx"]) {
    const src = fs.readFileSync(file, "utf8");
    const inserts = [...src.matchAll(/from\("messages"\)\.insert\(\{([\s\S]*?)\}\s*(?:as any\s*)?\)/g)];
    assert.ok(inserts.length > 0, file);
    for (const [, fields] of inserts) {
      for (const [, key] of fields.matchAll(/(?:^|[,{\s])([a-z_]+)\s*:/g)) {
        assert.ok(MESSAGE_COLUMNS.has(key), `${file}: messages has no column "${key}"`);
      }
    }
  }
});
