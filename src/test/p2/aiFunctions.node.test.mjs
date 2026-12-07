import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// AI functions (7 Dec): every one signs in the caller, checks the church, and is
// metered through the shared module; only the shared module talks to the provider.
const FNS = ["generate-ai-content", "generate-ai-email", "generate-sermon", "generate-quiz", "process-sermon-archive", "transcribe-audio"];
const src = (fn) => fs.readFileSync(`supabase/functions/${fn}/index.ts`, "utf8");
const shared = fs.readFileSync("supabase/functions/_shared/ai.ts", "utf8");

test("every AI function goes through beginAiRequest and releases on failure", () => {
  for (const fn of FNS) {
    const s = src(fn);
    assert.match(s, /from "\.\.\/_shared\/ai\.ts"/, fn);
    assert.match(s, new RegExp(`beginAiRequest\\(req, service, [^,]+, "${fn}"\\)`), fn);
    assert.match(s, /await failAiRequest\(service, request\)/, fn);
  }
});

test("only the shared module calls the provider; no function reads a model from the request", () => {
  for (const fn of FNS) {
    const s = src(fn);
    assert.doesNotMatch(s, /api\.groq\.com|api\.openai\.com|api\.anthropic\.com/, fn);
    assert.doesNotMatch(s, /GROQ_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY/, fn);
    assert.doesNotMatch(s, /model:\s*(body|params)\./, fn);
    assert.doesNotMatch(s, /tenant_subscriptions/, fn); // no hand-rolled metering
  }
  assert.match(shared, /const CHAT_MODEL = "/);
});

test("the provider key is checked before anything is reserved", () => {
  const begin = shared.slice(shared.indexOf("export async function beginAiRequest"));
  assert.ok(begin.indexOf("providerKey()") < begin.indexOf('rpc("reserve_ai_request"'));
  assert.ok(begin.indexOf("authorizeTenantActor") < begin.indexOf("providerKey()"));
  assert.match(begin, /if \(actor\.serviceRole \|\| !actor\.userId\) throw new AiError\("forbidden", 403\)/);
});

test("quiz files only from the caller's church folder; archive caller signed in before lookup", () => {
  assert.match(src("generate-quiz"), /file_path\.startsWith\(`\$\{tenant_id\}\/`\)/);
  assert.match(src("generate-quiz"), /file_path\.includes\("\.\."\)/);
  const a = src("process-sermon-archive");
  assert.ok(a.indexOf("await requireSignedIn(req, service)") < a.indexOf('.from("sermon_archives").select("*")'));
  assert.match(a, /path\.startsWith\(`\$\{archive\.tenant_id\}\/`\)/);
});

test("callers send the church and show plain-language AI errors", () => {
  assert.match(fs.readFileSync("src/pages/communications/ComposeEmail.tsx", "utf8"), /tenant_id: tenantId \}/);
  const tools = fs.readFileSync("src/pages/media/AITools.tsx", "utf8");
  assert.match(tools, /formData\.append\('tenantId', church\.tenantId \?\? ''\)/);
  assert.doesNotMatch(fs.readFileSync("src/pages/media/BibleExplorer.tsx", "utf8"), /model: "llama/);
  const errors = fs.readFileSync("src/lib/aiErrors.ts", "utf8");
  for (const code of ["not_in_plan", "credit_limit", "plan_inactive", "rate_limit", "ai_not_configured"]) assert.match(errors, new RegExp(`${code}:`));
});
