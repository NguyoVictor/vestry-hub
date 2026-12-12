// Cloudflare Turnstile (12 Dec 2026). Supabase Auth checks the token when CAPTCHA is
// switched on for the project: password sign-in, sign-up, password reset requests and
// email code requests. With no site key configured the widget is not shown and forms
// work as before (local development, or an environment with CAPTCHA off).
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

type TurnstileApi = {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
};
declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error("turnstile_load_failed")); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export const turnstileSiteKey = (): string => String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim();
/** True when forms must send a CAPTCHA token. */
export const captchaRequired = (): boolean => turnstileSiteKey().length > 0;

export type TurnstileHandle = { reset(): void };

type Props = {
  /** Called with a fresh token, or "" when it expires or fails. */
  onToken(token: string): void;
  action?: string;
  className?: string;
};

/** Tokens are single-use: call reset() after every attempt that used one. */
export const Turnstile = forwardRef<TurnstileHandle, Props>(function Turnstile({ onToken, action, className }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const siteKey = turnstileSiteKey();

  useImperativeHandle(ref, () => ({
    reset() {
      cb.current("");
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
    },
  }), []);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadScript().then(() => {
      if (cancelled || !box.current || !window.turnstile) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        action,
        theme: "auto",
        size: "flexible",
        callback: (t: string) => cb.current(t),
        "expired-callback": () => cb.current(""),
        "error-callback": () => cb.current(""),
      });
    }).catch(() => cb.current(""));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, action]);

  if (!siteKey) return null;
  return <div ref={box} className={className} data-testid="turnstile" />;
});
