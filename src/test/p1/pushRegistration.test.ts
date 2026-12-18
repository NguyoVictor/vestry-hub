import { beforeEach, describe, expect, it, vi } from "vitest";

// 18 Dec 2026: no device ever registered for push on staging because the
// permission prompt ran on page load (iPhone ignores it, Chrome hides it) and
// failures were silent. Push is now turned on from a tap, with a reason shown.

const invoke = vi.fn();
const getPushToken = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
vi.mock("@/lib/firebase", async () => {
  const real = await vi.importActual<typeof import("@/lib/firebase")>("@/lib/firebase");
  return { ...real, getPushToken: (ask: boolean) => getPushToken(ask), onForegroundMessage: () => () => {} };
});

import { registerPushDevice } from "@/hooks/useFcmToken";
import { pushProblemMessage, type PushProblem } from "@/lib/firebase";

beforeEach(() => {
  invoke.mockReset().mockResolvedValue({ error: null });
  getPushToken.mockReset();
  localStorage.clear();
});

describe("registerPushDevice", () => {
  it("passes ask through, so page loads never prompt and taps do", async () => {
    getPushToken.mockResolvedValue({ token: null, problem: "not-allowed" });
    await registerPushDevice("m1", "t1", false);
    await registerPushDevice("m1", "t1", true);
    expect(getPushToken.mock.calls).toEqual([[false], [true]]);
  });

  it("returns the reason and saves nothing when there is no token", async () => {
    getPushToken.mockResolvedValue({ token: null, problem: "needs-home-screen" });
    expect(await registerPushDevice("m1", "t1", true)).toEqual({ ok: false, problem: "needs-home-screen" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("saves a member's device with their Member Portal session", async () => {
    getPushToken.mockResolvedValue({ token: "fcm-abc" });
    localStorage.setItem("member_session", JSON.stringify({ memberId: "m1", tenantId: "t1", sessionToken: "sess" }));
    expect(await registerPushDevice("m1", "t1", true)).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith("register-device-token", {
      body: { user_id: "m1", tenant_id: "t1", token: "fcm-abc", device_type: "web", member_session_token: "sess" },
    });
  });

  it("does not send another person's session", async () => {
    getPushToken.mockResolvedValue({ token: "fcm-abc" });
    localStorage.setItem("member_session", JSON.stringify({ memberId: "other", tenantId: "t1", sessionToken: "sess" }));
    await registerPushDevice("m1", "t1", true);
    expect(invoke.mock.calls[0][1].body.member_session_token).toBeUndefined();
  });

  it("reports a rejected save", async () => {
    getPushToken.mockResolvedValue({ token: "fcm-abc" });
    invoke.mockResolvedValue({ error: new Error("403") });
    expect(await registerPushDevice("m1", "t1", true)).toEqual({ ok: false, problem: "rejected" });
  });
});

describe("pushProblemMessage", () => {
  it("tells iPhone users to add Vestry to the Home Screen", () => {
    expect(pushProblemMessage("needs-home-screen")).toMatch(/Add to Home Screen/);
  });
  it("has a distinct message for each problem", () => {
    const problems: PushProblem[] = ["unsupported", "needs-home-screen", "blocked", "not-allowed", "error"];
    expect(new Set(problems.map(pushProblemMessage)).size).toBe(problems.length);
  });
});
