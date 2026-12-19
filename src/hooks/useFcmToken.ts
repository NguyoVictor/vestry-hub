import { useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { LAUNCH_FEATURES } from "@/config/launchFlags";
import { getPushToken, onForegroundMessage, showForegroundNotification, type PushProblem } from "@/lib/firebase";

export type PushRegisterResult = { ok: boolean; problem?: PushProblem | "rejected" };

/**
 * Save this device's push token for a staff user (user id) or a member
 * (member id; the Member Portal session proves it). ask=true prompts for
 * permission and must run from a tap.
 */
export async function registerPushDevice(userId: string, tenantId: string, ask: boolean): Promise<PushRegisterResult> {
  const result = await getPushToken(ask);
  if (!result.token) return { ok: false, problem: result.problem ?? "error" };

  let memberSessionToken: string | undefined;
  try {
    const raw = localStorage.getItem("member_session");
    const memberSession = raw ? JSON.parse(raw) : null;
    if (memberSession?.memberId === userId && memberSession?.tenantId === tenantId) {
      memberSessionToken = memberSession.sessionToken;
    }
  } catch {
    memberSessionToken = undefined;
  }

  const { error } = await supabase.functions.invoke("register-device-token", {
    body: { user_id: userId, tenant_id: tenantId, token: result.token, device_type: "web", member_session_token: memberSessionToken },
  });
  if (error) {
    console.warn("Push token registration was not accepted");
    return { ok: false, problem: "rejected" };
  }
  return { ok: true };
}

export function useFcmToken(userId: string | null, tenantId: string | null) {
  useEffect(() => {
    if (!LAUNCH_FEATURES.push) return; // push notifications deferred for launch
    if (!userId || !tenantId) return;

    // 18 Dec 2026: never prompt on page load (iPhone ignores it, Chrome hides it).
    // Refresh the token only when permission was already given; people turn
    // push on with a button (Member Portal Settings, staff Notifications settings).
    registerPushDevice(userId, tenantId, false).catch(() => {});

    // Foreground messages (app is open): show a real phone notification;
    // fall back to an in-page message if the device does not allow it.
    const unsubscribe = onForegroundMessage((payload) => {
      void showForegroundNotification(payload).then((shown) => {
        if (shown) return;
        toast(payload.notification?.title ?? "New Notification", {
          description: payload.notification?.body,
          duration: 6000,
        });
      });
    });

    return () => { if (typeof unsubscribe === "function") unsubscribe(); };
  }, [userId, tenantId]);
}
