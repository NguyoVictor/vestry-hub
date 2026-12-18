import { describe, expect, it } from "vitest";
import { kenyanMobile } from "@/lib/kenyanMobile";
import { kenyanMobile as serverKenyanMobile } from "../../../supabase/functions/_shared/sozuri";

// 18 Dec 2026: the SMS page saves the number the test SMS goes to; it must
// accept exactly what the server accepts.
describe("kenyanMobile (page) matches the server rule", () => {
  const inputs = [
    "0712345678", "0712 345 678", "+254712345678", "254112345678", "712345678", "112345678",
    "0812345678", "+255712345678", "07123", "", null, undefined, "abc", "+254-712-345-678",
  ];
  it.each(inputs.map((v) => [v]))("%s", (v) => {
    expect(kenyanMobile(v)).toBe(serverKenyanMobile(v));
  });
  it("normalises to 254 form", () => {
    expect(kenyanMobile("0712 345 678")).toBe("254712345678");
    expect(kenyanMobile("+255712345678")).toBe("");
  });
});
