// Plain-language messages for the AI functions' error codes (7 Dec 2026).
// The functions reply { error: <code>, message }; functionGuard copies `error`
// into the thrown error's message, so the code arrives here as error.message.
import { FeatureUnavailableError } from "@/config/launchFlags";

const MESSAGES: Record<string, string> = {
  not_in_plan: "AI is part of the Pro plan. You can upgrade in Settings → Billing.",
  credit_limit: "Your church has used this month's AI allowance. Buy a top-up in Settings → Billing or wait for the monthly reset.",
  plan_inactive: "Your subscription needs to be renewed before AI can be used.",
  rate_limit: "Too many AI requests. Please wait a minute and try again.",
  ai_not_configured: "AI is not set up yet.",
  forbidden: "You do not have permission to use AI for this church.",
  unauthorized: "Please sign in again.",
  file_too_large: "That file is too large.",
  no_text: "Could not read text from this file. Try a TXT or DOCX file.",
  empty_transcription: "No speech was found in this recording.",
  ai_bad_output: "The AI did not return a usable result. Please try again.",
};

export function aiErrorText(error: unknown, fallback = "AI could not finish this. Please try again."): string {
  if (error instanceof FeatureUnavailableError) return error.message;
  const msg = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const code = msg.trim();
  if (MESSAGES[code]) return MESSAGES[code];
  if (code.startsWith("ai_provider_") || code === "ai_empty") return "The AI service did not respond. Please try again.";
  if (/failed to fetch|network/i.test(code)) return "Could not connect. Check your internet connection and try again.";
  return fallback;
}
