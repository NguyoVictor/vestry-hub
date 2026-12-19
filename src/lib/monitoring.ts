import * as Sentry from "@sentry/react";
import posthog from "posthog-js";

// ── Sentry ────────────────────────────────────────────────────────────────────

export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || !import.meta.env.PROD) return;

  try {
    Sentry.init({
      dsn,
      integrations: [
        Sentry.browserTracingIntegration(),
        // Church data is personal (names, phones, giving): replays never record text or media.
        Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }),
      ],
      sendDefaultPii: false,
      // 19 Dec 2026: Outlook / Microsoft Defender link scanners open emailed links
      // in a bot browser that raises this; it never comes from a real visitor.
      ignoreErrors: [/Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+/],
      tracesSampleRate: 0.2, // stays inside the free quota
      replaysSessionSampleRate: 0.1,
      replaysOnErrorSampleRate: 1.0,
    });
  } catch {
    // fail silently — never crash the app
  }
}

// ── PostHog ───────────────────────────────────────────────────────────────────

export function initPostHog() {
  const key = import.meta.env.VITE_POSTHOG_KEY;
  const host = import.meta.env.VITE_POSTHOG_HOST;

  // Only initialize if a real key is provided — never use a placeholder
  if (!key || key.trim() === "" || key === "fake_token") return;
  if (!host || host.trim() === "") return;

  try {
    posthog.init(key, {
      api_host: host,
      capture_pageview: false, // handled manually on route change
      persistence: "localStorage",
    });
  } catch {
    // fail silently — never crash the app
  }
}

export function capturePageView(path: string) {
  try {
    if (posthog.__loaded) posthog.capture("$pageview", { $current_url: path });
  } catch { /* noop */ }
}

export function captureEvent(event: string, properties?: Record<string, unknown>) {
  try {
    if (posthog.__loaded) posthog.capture(event, properties);
  } catch { /* noop */ }
}

export function identifyUser(id: string, traits?: Record<string, unknown>) {
  try {
    if (posthog.__loaded) posthog.identify(id, traits);
  } catch { /* noop */ }
}
