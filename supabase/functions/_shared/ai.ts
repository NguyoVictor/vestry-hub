// Shared AI request handling (7 Dec 2026).
//
// Every AI function goes through beginAiRequest():
//   1. the caller is an active staff account of that church (members and other
//      churches are refused);
//   2. the AI provider is configured (checked BEFORE anything is counted);
//   3. reserve_ai_request: AI in the church's plan (Pro), subscription usable,
//      monthly allowance + top-ups not used up, max 10 requests a minute a person.
// If the provider call then fails, failAiRequest() gives the credit back.
//
// chatCompletion() is the only place that talks to the provider, so changing
// provider later touches this file only. The model is fixed server-side; callers
// cannot choose it.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { authorizeTenantActor } from "./authorize-tenant-actor.ts";

export class AiError extends Error {
  constructor(public code: string, public status: number, message?: string) {
    super(message ?? code);
  }
}

export type AiRequest = { userId: string; reservationId: number };

const PROVIDER_URL = "https://api.groq.com/openai/v1";
// llama-3.3-70b-versatile was retired by Groq (12 Dec 2026 check); gpt-oss-120b is
// a reasoning model, so keep its reasoning short to leave room for the answer.
const CHAT_MODEL = "openai/gpt-oss-120b";
const REASONING_EFFORT = "low";
const TRANSCRIBE_MODEL = "whisper-large-v3";

function providerKey(): string {
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) throw new AiError("ai_not_configured", 503, "AI is not set up yet.");
  return key;
}

/** Cheap first gate for functions that must look something up before beginAiRequest. */
export async function requireSignedIn(req: Request, service: SupabaseClient): Promise<void> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new AiError("unauthorized", 401);
  const { data, error } = await service.auth.getUser(token);
  if (error || !data.user) throw new AiError("unauthorized", 401);
}

export async function beginAiRequest(
  req: Request,
  service: SupabaseClient,
  tenantId: unknown,
  functionName: string,
): Promise<AiRequest> {
  if (typeof tenantId !== "string" || !tenantId.trim()) throw new AiError("tenant_required", 400);
  let actor: { userId: string | null; serviceRole: boolean };
  try {
    actor = await authorizeTenantActor(req, service, tenantId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    throw msg === "unauthorized" ? new AiError("unauthorized", 401) : new AiError("forbidden", 403);
  }
  // AI is only ever used by a person; the service key is not an AI caller.
  if (actor.serviceRole || !actor.userId) throw new AiError("forbidden", 403);
  providerKey();

  const { data, error } = await service.rpc("reserve_ai_request", {
    p_tenant_id: tenantId,
    p_actor_id: actor.userId,
    p_function_name: functionName,
  });
  if (error) {
    const m = error.message || "";
    if (m.includes("ai_rate_limit")) throw new AiError("rate_limit", 429, "Too many AI requests. Please wait a minute and try again.");
    if (m.includes("ai_not_in_plan")) throw new AiError("not_in_plan", 403, "AI is part of the Pro plan.");
    if (m.includes("ai_plan_inactive")) throw new AiError("plan_inactive", 402, "Your subscription needs to be renewed to use AI.");
    if (m.includes("ai_credit_limit")) throw new AiError("credit_limit", 402, "Your church has used this month's AI allowance.");
    throw new AiError("ai_unavailable", 503);
  }
  return { userId: actor.userId, reservationId: Number(data) };
}

/** Give the credit back when the request did not produce a result. */
export async function failAiRequest(service: SupabaseClient, request: AiRequest | null): Promise<void> {
  if (!request) return;
  try {
    await service.rpc("release_ai_request", { p_request_id: request.reservationId });
  } catch {
    // best effort; the hourly reset still applies
  }
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export async function chatCompletion(
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number } = {},
): Promise<string> {
  const res = await fetch(`${PROVIDER_URL}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${providerKey()}` },
    body: JSON.stringify({
      model: CHAT_MODEL,
      reasoning_effort: REASONING_EFFORT,
      messages,
      max_tokens: opts.maxTokens ?? 4096,
      ...(opts.temperature === undefined ? {} : { temperature: opts.temperature }),
    }),
  });
  if (!res.ok) throw new AiError(`ai_provider_${res.status}`, 502, "The AI service did not respond. Please try again.");
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new AiError("ai_empty", 502, "The AI service returned nothing. Please try again.");
  return text;
}

export async function transcribe(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("model", TRANSCRIBE_MODEL);
  form.append("response_format", "text");
  const res = await fetch(`${PROVIDER_URL}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${providerKey()}` },
    body: form,
  });
  if (!res.ok) throw new AiError(`ai_provider_${res.status}`, 502, "Transcription failed. Please try again.");
  return await res.text();
}

export const aiCors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export function aiJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...aiCors, "Content-Type": "application/json" } });
}

/** User-facing error reply; internal details are logged, never returned. */
export function aiErrorResponse(fn: string, err: unknown): Response {
  if (err instanceof AiError) {
    if (err.status >= 500) console.error(`${fn}: ${err.code}`);
    return aiJson({ error: err.code, message: err.message }, err.status);
  }
  console.error(`${fn}: unexpected`, err instanceof Error ? err.message : "unknown");
  return aiJson({ error: "ai_failed", message: "Something went wrong. Please try again." }, 500);
}
