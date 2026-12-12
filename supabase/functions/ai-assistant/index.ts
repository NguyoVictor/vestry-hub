import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { aiCors, aiErrorResponse, aiJson, AiError, beginAiRequest, chatCompletion, failAiRequest, type AiRequest, type ChatMessage } from "../_shared/ai.ts";
import { authorizeTenantActor } from "../_shared/authorize-tenant-actor.ts";
import { ASSISTANT_SYSTEM, ASSISTANT_TASKS, buildTaskTurn, buildUserTurn, isoDate, parseTask, runLookups, type Db, type Levels } from "../_shared/assistant-lookups.ts";

// AI assistant (O5, Pro), 7 Dec 2026.
//   { tenant_id, mode: "lookups" }   -> the person's own church figures; no AI, not counted.
//   { tenant_id, question, history } -> answer from those figures; Pro, metered (_shared/ai.ts).
//   { tenant_id, task }              -> quick report: "summary" | "report" | "trends" (12 Dec);
//                                       fixed server-side instructions; Pro, metered, one request.
// All data lookups run as the signed-in person (their token), so database rules apply.

const MAX_QUESTION = 1000;
const MAX_HISTORY = 8;

function userClient(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function myLevels(db: ReturnType<typeof userClient>, tenantId: string): Promise<Levels> {
  const { data, error } = await db.rpc("my_permission_levels", { p_tenant_id: tenantId });
  if (error || !data) throw new AiError("forbidden", 403);
  const d = data as { is_admin?: boolean; levels?: Record<string, string> };
  return { is_admin: d.is_admin === true, levels: d.levels ?? {} };
}

function cleanHistory(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-MAX_HISTORY)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: aiCors });
  if (req.method !== "POST") return aiJson({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  let request: AiRequest | null = null;
  try {
    const body = await req.json().catch(() => ({}));
    const tenantId = typeof body?.tenant_id === "string" ? body.tenant_id.trim() : "";
    if (!tenantId) throw new AiError("tenant_required", 400);

    if (body?.mode === "lookups") {
      let actor: { userId: string | null; serviceRole: boolean };
      try {
        actor = await authorizeTenantActor(req, service, tenantId);
      } catch (e) {
        throw (e instanceof Error && e.message === "unauthorized") ? new AiError("unauthorized", 401) : new AiError("forbidden", 403);
      }
      if (actor.serviceRole || !actor.userId) throw new AiError("forbidden", 403);
      const db = userClient(req);
      const lookups = await runLookups(db as unknown as Db, tenantId, await myLevels(db, tenantId), new Date(), body?.args ?? {});
      return aiJson({ lookups });
    }

    const task = body?.task === undefined ? null : parseTask(body.task);
    if (body?.task !== undefined && !task) throw new AiError("task_unknown", 400, "Unknown report type.");
    const question = typeof body?.question === "string" ? body.question.trim() : "";
    if (!task) {
      if (question.length < 2) throw new AiError("question_required", 400, "Please type a question.");
      if (question.length > MAX_QUESTION) throw new AiError("question_too_long", 400, "Please keep the question under 1,000 characters.");
    }

    // Staff of this church, provider configured, Pro, allowance, rate limit; counts one request.
    request = await beginAiRequest(req, service, tenantId, "ai-assistant");
    const db = userClient(req);
    const args = task ? ASSISTANT_TASKS[task].args : (body?.args ?? {});
    const lookups = await runLookups(db as unknown as Db, tenantId, await myLevels(db, tenantId), new Date(), args);
    const today = isoDate(new Date());
    const answer = await chatCompletion(task
      ? [{ role: "system", content: ASSISTANT_SYSTEM }, { role: "user", content: buildTaskTurn(task, lookups, today) }]
      : [{ role: "system", content: ASSISTANT_SYSTEM }, ...cleanHistory(body?.history), { role: "user", content: buildUserTurn(question, lookups, today) }],
      { maxTokens: task ? ASSISTANT_TASKS[task].maxTokens : 1200, temperature: 0.2 });
    return aiJson({ answer, task, sources: lookups.map((l) => ({ name: l.name, label: l.label, restricted: l.restricted === true })) });
  } catch (err) {
    await failAiRequest(service, request);
    return aiErrorResponse("ai-assistant", err);
  }
});
