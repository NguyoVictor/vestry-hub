import { initializeApp, getApps } from "firebase/app";
import { getMessaging, getToken, isSupported, onMessage, type Messaging, type MessagePayload } from "firebase/messaging";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? "AIzaSyCW1ki-BZKbV7rBbXzKXuBjuns_fyw6XXU",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? "vestry-hub.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? "vestry-hub",
  storageBucket: "vestry-hub.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? "118420456778",
  appId: import.meta.env.VITE_FIREBASE_APP_ID ?? "1:118420456778:web:51e01b023c8b7362fb6db3",
};

// Initialise only once (Vite HMR can re-run this module)
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

let messaging: Messaging | null = null;

// 19 Dec 2026: ask Firebase first. getMessaging() on a browser without push
// support (in-app browsers, older Safari) throws "messaging/unsupported-browser"
// from a background promise that no try/catch can reach, which Sentry recorded
// as an unhandled rejection. Only create messaging where it is supported.
const messagingReady: Promise<Messaging | null> =
  typeof window === "undefined" || !("serviceWorker" in navigator)
    ? Promise.resolve(null)
    : isSupported()
        .catch(() => false)
        .then((ok) => {
          if (!ok) return null;
          try {
            messaging = getMessaging(app);
          } catch {
            messaging = null;
          }
          return messaging;
        });

export { app, messaging, messagingReady };

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY ?? "BI6Ig92jzwqoyHfF0ovU-O7C2CofynlQSR5AsQ6jVnET4ZdfkPh8OlbwdLjyUu2_KRYG3dQdroZPs6PB8GwuUrU";

export type PushProblem = "unsupported" | "needs-home-screen" | "blocked" | "not-allowed" | "error";
export type PushTokenResult = { token: string | null; problem?: PushProblem };

/** iPhone/iPad Safari only allows web push for a site added to the Home Screen. */
function isIosBrowserTab(): boolean {
  if (typeof navigator === "undefined") return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

/**
 * Get this device's FCM token.
 * ask=false: only when permission was already granted (never prompts; safe on page load).
 * ask=true: asks for permission; call it from a tap, which iPhone and Chrome require.
 * 18 Dec 2026: returns why push is unavailable instead of failing silently.
 */
export async function getPushToken(ask: boolean): Promise<PushTokenResult> {
  const m = await messagingReady;
  if (typeof window === "undefined" || !("Notification" in window) || !m) {
    return { token: null, problem: isIosBrowserTab() ? "needs-home-screen" : "unsupported" };
  }
  try {
    let permission = Notification.permission;
    if (permission === "denied") return { token: null, problem: "blocked" };
    if (permission !== "granted") {
      if (!ask) return { token: null, problem: "not-allowed" };
      permission = await Notification.requestPermission();
      if (permission === "denied") return { token: null, problem: "blocked" };
      if (permission !== "granted") return { token: null, problem: "not-allowed" };
    }
    const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
    const token = await getToken(m, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
    return token ? { token } : { token: null, problem: "error" };
  } catch {
    return { token: null, problem: "error" };
  }
}

/** What to tell the person when push could not be turned on. */
export function pushProblemMessage(problem: PushProblem): string {
  switch (problem) {
    case "needs-home-screen":
      return "On iPhone, tap Share, then Add to Home Screen, open Vestry from the Home Screen and try again.";
    case "unsupported":
      return "This browser cannot receive push notifications. Try Chrome, Edge or Firefox.";
    case "blocked":
      return "Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.";
    case "not-allowed":
      return "Notifications were not allowed. Tap the button again and choose Allow.";
    default:
      return "Could not turn on notifications on this device. Please try again.";
  }
}

/**
 * 19 Dec 2026: show a push that arrives while Vestry is open as a real phone
 * notification, like the service worker does when it is closed. The browser
 * hands foreground pushes to the page instead of showing them. Returns false
 * (caller falls back to an in-page message) when that is not possible.
 */
export async function showForegroundNotification(payload: MessagePayload): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) return false;
  if (Notification.permission !== "granted") return false;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    let registration = registrations.find((r) => r.active?.scriptURL.endsWith("/firebase-messaging-sw.js"));
    if (!registration) {
      await navigator.serviceWorker.register("/firebase-messaging-sw.js");
      registration = await navigator.serviceWorker.ready;
    }
    const data = payload.data ?? {};
    const link = payload.fcmOptions?.link ?? data.link ?? "/";
    await registration.showNotification(payload.notification?.title ?? "New Notification", {
      body: payload.notification?.body ?? "You have a new message",
      icon: "/favicon.ico",
      badge: "/favicon.ico",
      tag: "vestry-notification",
      requireInteraction: data.priority === "urgent",
      data: { ...data, link },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Listen for foreground messages (app is open and focused).
 */
export function onForegroundMessage(callback: (payload: MessagePayload) => void) {
  let unsubscribe: (() => void) | null = null;
  let stopped = false;
  void messagingReady.then((m) => {
    if (m && !stopped) unsubscribe = onMessage(m, callback);
  });
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}
