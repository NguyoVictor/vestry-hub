import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Media storage rules (20261205090000): every media bucket is scoped to the church folder.
const file = fs.readdirSync("supabase/migrations").find((f) => f.includes("media_storage_scoping"));
const sql = file ? fs.readFileSync(path.join("supabase/migrations", file), "utf8") : "";
const MEDIA = ["sermon-audio", "sermon-documents", "sermon-thumbnails", "sermon-archives", "church-audio",
  "church-video", "church-media", "song-cover-art", "resources", "quiz-covers", "facility-videos"];

test("no media bucket keeps an 'any signed-in user' rule", () => {
  assert.ok(sql, "media_storage_scoping migration missing");
  for (const name of ["auth_upload_church_audio", "auth_upload_church_video", "auth_upload_quiz_covers",
    "auth_upload_sermon_archives", "facility_videos_upload", "survey_uploads_insert", "survey_uploads_admin_read",
    "auth_upload_church_media", "auth_upload_resources", "Authenticated users can upload sermon audio"]) {
    assert.ok(sql.includes(name), `old rule ${name} must be dropped`);
  }
  // New rules never grant on the bucket name alone.
  assert.doesNotMatch(sql, /with check \(bucket_id = '[a-z-]+'\)\s*;/);
});

test("every media bucket has a church-folder write rule", () => {
  const writer = sql.slice(sql.indexOf("function private.media_bucket_can_write"), sql.indexOf("function private.media_bucket_can_read"));
  for (const bucket of MEDIA) assert.match(writer, new RegExp(`when '${bucket}'`), bucket);
  assert.match(writer, /storage\.foldername\(p_name\)\)\[1\]/);
  assert.match(writer, /else false/);
});

test("public survey files go under an open survey of that church", () => {
  assert.match(sql, /private\.member_can_view_survey\(v_parts\[2\], v_parts\[1\]\)/);
  const page = fs.readFileSync("src/pages/public/SurveyTake.tsx", "utf8");
  assert.match(page, /uploadFolder=\{`\$\{survey\.tenant_id\}\/\$\{surveyId\}`\}/);
});

// Separate Media permission (20261205100000).
const permFile = fs.readdirSync("supabase/migrations").find((f) => f.includes("media_permission_and_tables"));
const perm = permFile ? fs.readFileSync(path.join("supabase/migrations", permFile), "utf8") : "";

test("Media is a permission area in the database and on every permission screen", () => {
  assert.ok(perm, "media_permission_and_tables migration missing");
  assert.equal((perm.match(/'church_settings','media_management'/g) || []).length, 2, "role check + my_permission_levels");
  for (const f of ["src/hooks/usePermissions.ts", "src/lib/rolePermissions.ts", "src/pages/settings/Users.tsx",
    "src/components/shared/ReadOnlyBanner.tsx", "src/components/shared/NoAccessPanel.tsx"]) {
    assert.match(fs.readFileSync(f, "utf8"), /media_management/, f);
  }
});

test("existing roles keep their access: Media copies Communication tools", () => {
  assert.match(perm, /jsonb_build_object\('media_management', permissions -> 'communication_tools'\)/);
  assert.match(perm, /select f\.user_id, f\.tenant_id, 'media_management', f\.level/);
});

test("media tables: no 'anyone in the church' rule; members only see published sermons", () => {
  assert.match(perm, /execute format\('drop policy %I on public\.%I'/);
  assert.doesNotMatch(perm.slice(perm.indexOf("Drop every existing rule")), /get_my_tenant_id/);
  assert.match(perm, /sermons_member_read[\s\S]{0,120}using \(is_published and private\.member_has_tenant/);
});
