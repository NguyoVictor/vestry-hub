import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { deliveryStatus, kenyanMobile, personalise, smsText, sozuriSend, verifySozuriSignature } from "../../../supabase/functions/_shared/sozuri";

// SMS on Sozuri, one account per church (12 Dec 2026).
const creds = { project: "Grace", api_key: "k", sender_id: "GRACE", message_type: "transactional" as const };
const reply = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("sozuri helpers", () => {
  it("normalises Kenyan mobile numbers and refuses anything else", () => {
    expect(kenyanMobile("0712 345 678")).toBe("254712345678");
    expect(kenyanMobile("+254-112-345-678")).toBe("254112345678");
    expect(kenyanMobile("712345678")).toBe("254712345678");
    expect(kenyanMobile("020 123 4567")).toBe("");
    expect(kenyanMobile("+44 7700 900123")).toBe("");
    expect(kenyanMobile(null)).toBe("");
  });

  it("keeps only characters Sozuri accepts and caps the length", () => {
    expect(smsText("Hi “Jane” – see you 🙏 at 9am!")).toBe('Hi "Jane" - see you  at 9am!');
    expect(smsText("x".repeat(2000)).length).toBe(918);
  });

  it("fills placeholders per recipient", () => {
    expect(personalise("Hi {{first_name}}, from {{church_name}}", { name: "Jane Doe" }, "Grace")).toBe("Hi Jane, from Grace");
    expect(personalise("{{full_name}}", {}, "Grace")).toBe("Friend");
  });

  it("maps delivery report statuses", () => {
    expect(deliveryStatus("success")).toBe("delivered");
    expect(deliveryStatus("absent_subscriber")).toBe("failed");
    expect(deliveryStatus("")).toBe("sent");
  });
});

describe("sozuriSend", () => {
  it("sends with the church's key, project, sender name and an idempotency key", async () => {
    const f = reply(200, { messageData: { messages: 1 }, recipients: [{ messageId: "m1", status: "accepted", statusCode: "11" }] });
    vi.stubGlobal("fetch", f);
    expect(await sozuriSend(creds, "254712345678", "Hi", "row-1")).toEqual({ ok: true, messageId: "m1", status: "accepted" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://sozuri.net/api/v2/messaging");
    expect(init.headers.Authorization).toBe("Bearer k");
    expect(init.headers["Idempotency-Key"]).toBe("row-1");
    expect(JSON.parse(init.body)).toMatchObject({ project: "Grace", from: "GRACE", to: "254712345678", message: "Hi", type: "transactional" });
  });

  it("treats HTTP 200 'Error.' refusals as failures (not retried unless temporary)", async () => {
    vi.stubGlobal("fetch", reply(200, { messageData: { message: "Error. Insufficient balance." } }));
    expect(await sozuriSend(creds, "254712345678", "Hi", "r")).toMatchObject({ ok: false, transient: false });
    vi.stubGlobal("fetch", reply(200, { messageData: { message: "Error. Temporary system error." } }));
    expect(await sozuriSend(creds, "254712345678", "Hi", "r")).toMatchObject({ ok: false, transient: true });
  });

  it("retries rate limits and server errors, not bad keys or unregistered sender names", async () => {
    vi.stubGlobal("fetch", reply(429, { error_code: "RATE_LIMITED" }));
    expect(await sozuriSend(creds, "254712345678", "Hi", "r")).toMatchObject({ ok: false, transient: true });
    vi.stubGlobal("fetch", reply(401, { error_code: "AUTHENTICATION_FAILED" }));
    expect(await sozuriSend(creds, "254712345678", "Hi", "r")).toEqual({ ok: false, transient: false, reason: "AUTHENTICATION_FAILED" });
    vi.stubGlobal("fetch", reply(200, { recipients: [{ status: "sender_not_registered", statusCode: "24" }] }));
    expect(await sozuriSend(creds, "254712345678", "Hi", "r")).toEqual({ ok: false, transient: false, reason: "sender_not_registered" });
  });
});

describe("delivery report signature", () => {
  const secret = "szs_testsecret1234567890";
  const body = '{"messageId":"m1","status":"success"}';
  const sign = (t: number, b = body) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${b}`).digest("hex")}`;

  it("accepts a fresh, correctly signed report", async () => {
    expect(await verifySozuriSignature(sign(1000), body, secret, 1010)).toBe(true);
  });
  it("rejects tampered bodies, wrong secrets, stale or missing signatures", async () => {
    expect(await verifySozuriSignature(sign(1000), body.replace("success", "failed"), secret, 1010)).toBe(false);
    expect(await verifySozuriSignature(sign(1000), body, "szs_other", 1010)).toBe(false);
    expect(await verifySozuriSignature(sign(1000), body, secret, 1400)).toBe(false);
    expect(await verifySozuriSignature(null, body, secret, 1010)).toBe(false);
  });
});
