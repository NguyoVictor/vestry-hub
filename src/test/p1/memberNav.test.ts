import { describe, expect, it } from "vitest";
import { MEMBER_TABS, CHURCH_ITEMS, ME_ITEMS, activeMemberTab } from "@/config/memberNav";
import { isMemberPathEnabled } from "@/config/modules";

// 18 Dec 2026: phone member nav = five tabs; every member page must be reachable.
describe("member five-tab navigation", () => {
  it("has the five agreed tabs in order", () => {
    expect(MEMBER_TABS.map((t) => t.label)).toEqual(["Home", "Church", "Give", "Messages", "Me"]);
  });

  it("lights the right tab for pages under it", () => {
    expect(activeMemberTab("/member")).toBe("/member");
    expect(activeMemberTab("/member/sermons/abc")).toBe("/member/church");
    expect(activeMemberTab("/member/church")).toBe("/member/church");
    expect(activeMemberTab("/member/give")).toBe("/member/give");
    expect(activeMemberTab("/member/settings")).toBe("/member/me");
    expect(activeMemberTab("/member/notifications")).toBe("/member/me");
    expect(activeMemberTab("/member/groups/g1")).toBe("/member/church");
  });

  it("reaches Settings, Profile and Notifications from Me", () => {
    const paths = ME_ITEMS.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["/member/settings", "/member/profile", "/member/notifications"]));
  });

  it("does not list a page in both hubs", () => {
    const church = new Set(CHURCH_ITEMS.map((i) => i.path));
    expect(ME_ITEMS.filter((i) => church.has(i.path))).toEqual([]);
  });

  it("keeps the hub pages always on", () => {
    const off = { admin: {}, member_portal: {} } as unknown as Parameters<typeof isMemberPathEnabled>[1];
    expect(isMemberPathEnabled("/member/church", off)).toBe(true);
    expect(isMemberPathEnabled("/member/me", off)).toBe(true);
  });
});
