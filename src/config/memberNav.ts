import {
  Home, Church, Heart, MessageCircle, CircleUser, BookOpen, BookMarked, CalendarDays,
  Megaphone, Users, HousePlus, Quote, Image, Radio, User, Bell, Receipt, Target,
  HandHeart, Clock, Baby, Settings, type LucideIcon,
} from "lucide-react";

// 18 Dec 2026: member portal on phones uses five tabs (Home, Church, Give,
// Messages, Me). Church gathers what the church shares; Me gathers what is
// about the member. Every item is still filtered by isMemberPathEnabled.

export type MemberNavItem = { path: string; label: string; icon: LucideIcon; tint?: string };
export type MemberTab = MemberNavItem & { exact?: boolean; covers?: string[] };

export const CHURCH_ITEMS: MemberNavItem[] = [
  { path: "/member/sermons", label: "Sermons", icon: BookOpen, tint: "bg-indigo-100 text-indigo-700" },
  { path: "/member/events", label: "Events & Services", icon: CalendarDays, tint: "bg-amber-100 text-amber-700" },
  { path: "/member/announcements", label: "Announcements", icon: Megaphone, tint: "bg-rose-100 text-rose-700" },
  { path: "/member/watch-live", label: "Watch Live", icon: Radio, tint: "bg-red-100 text-red-700" },
  { path: "/member/groups", label: "Groups", icon: Users, tint: "bg-green-100 text-green-700" },
  { path: "/member/house-fellowships", label: "House Fellowships", icon: HousePlus, tint: "bg-teal-100 text-teal-700" },
  { path: "/member/church-media", label: "Photos", icon: Image, tint: "bg-sky-100 text-sky-700" },
  { path: "/member/bible", label: "Bible", icon: BookMarked, tint: "bg-violet-100 text-violet-700" },
  { path: "/member/testimonies", label: "Testimonies", icon: Quote, tint: "bg-orange-100 text-orange-700" },
];

export const ME_ITEMS: MemberNavItem[] = [
  { path: "/member/profile", label: "Profile", icon: User },
  { path: "/member/notifications", label: "Notifications", icon: Bell },
  { path: "/member/giving-history", label: "My Giving", icon: Receipt },
  { path: "/member/pledge-campaigns", label: "Pledges", icon: Target },
  { path: "/member/requests", label: "My Requests", icon: HandHeart },
  { path: "/member/appointments", label: "My Appointments", icon: Clock },
  { path: "/member/children", label: "My Children", icon: Baby },
  { path: "/member/settings", label: "Settings", icon: Settings },
];

export const MEMBER_TABS: MemberTab[] = [
  { path: "/member", label: "Home", icon: Home, exact: true },
  { path: "/member/church", label: "Church", icon: Church, covers: CHURCH_ITEMS.map((i) => i.path) },
  { path: "/member/give", label: "Give", icon: Heart },
  { path: "/member/messages", label: "Messages", icon: MessageCircle },
  { path: "/member/me", label: "Me", icon: CircleUser, covers: ME_ITEMS.map((i) => i.path) },
];

/** Which tab is lit for the page being shown. */
export function activeMemberTab(pathname: string): string | null {
  const under = (base: string) => pathname === base || pathname.startsWith(base + "/");
  for (const tab of MEMBER_TABS) {
    if (tab.exact ? pathname === tab.path : under(tab.path)) return tab.path;
    if (tab.covers?.some(under)) return tab.path;
  }
  return null;
}
