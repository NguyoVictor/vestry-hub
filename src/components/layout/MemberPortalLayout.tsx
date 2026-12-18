import { useEffect } from "react";
import { Outlet, NavLink, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { AgeAwareProvider } from "@/contexts/AgeAwareContext";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useFcmToken } from "@/hooks/useFcmToken";
import { cn } from "@/lib/utils";
import {
  Home, Heart, CalendarDays, MessageCircle, BookOpen,
  Megaphone, Users, LogOut, HandHeart, Quote, Baby, Clock, Target, Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotificationBell } from "@/components/ui/notifications-1";
import { useNotificationBell } from "@/hooks/useNotificationBell";
import type { MemberNotification } from "@/components/ui/notifications-1";
import { isMemberPathEnabled } from "@/config/modules";
import { MEMBER_TABS, activeMemberTab } from "@/config/memberNav";


const SIDEBAR_NAV = [
  { path: "/member", label: "Home", icon: Home, exact: true },
  { path: "/member/give", label: "Give Online", icon: Heart },
  { path: "/member/events", label: "Events & Services", icon: CalendarDays },
  { path: "/member/sermons", label: "Sermons", icon: BookOpen },
  { path: "/member/bible", label: "Bible", icon: BookOpen },
  { path: "/member/announcements", label: "Announcements", icon: Megaphone },
  { path: "/member/messages", label: "Messages", icon: MessageCircle },
  { path: "/member/groups", label: "My Groups", icon: Users },
  { path: "/member/house-fellowships", label: "House Fellowships", icon: Home },
  { path: "/member/giving-history", label: "My Giving", icon: Heart },
  { path: "/member/pledge-campaigns", label: "Pledge Campaigns", icon: Target },
  { path: "/member/requests", label: "My Requests", icon: HandHeart },
  { path: "/member/appointments", label: "My Appointments", icon: Clock },
  { path: "/member/children", label: "My Children", icon: Baby },
  { path: "/member/testimonies", label: "Testimonies", icon: Quote },
  { path: "/member/settings", label: "Settings", icon: Settings },
];

// ─── Layout ───────────────────────────────────────────────────────────────────

export function MemberPortalLayout() {
  const member = useMemberPortal();
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();

  // Register FCM token for push notifications
  useFcmToken(member.memberId, member.tenantId);

  const signOut = async () => {
    localStorage.removeItem("member_session");
    navigate("/member/login");
  };

  // ── Notification bell via hook ──
  const { notifications, markAllRead, markOneRead } = useNotificationBell();
  const visibleSidebarNav = SIDEBAR_NAV.filter(item => isMemberPathEnabled(item.path, member.enabledModules));
  // 18 Dec 2026: phones get five tabs (Home, Church, Give, Messages, Me);
  // Church and Me are hub pages listing every page the church has switched on.
  const visibleTabs = MEMBER_TABS.filter(tab => tab.covers || isMemberPathEnabled(tab.path, member.enabledModules));
  const currentTab = activeMemberTab(location.pathname);
  const routeEnabled = isMemberPathEnabled(location.pathname, member.enabledModules);

  // ── Realtime subscription: invalidate on new notification ──
  useEffect(() => {
    const channel = supabase.channel(`member-notifs-layout-${member.memberId}`);
    channel.on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "notifications",
      filter: `user_id=eq.${member.memberId}`,
    }, () => {
      qc.invalidateQueries({ queryKey: ["member-notifications", member.memberId] });
    });
    channel.subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [member.memberId, qc]);

  // ── Notification click handler ──
  const handleNotificationClick = (notif: MemberNotification) => {
    markOneRead(notif.id);
    
    // Handle different notification types
    if (notif.type === "broadcast") {
      // 18 Dec 2026: open the notifications page, where the whole message shows.
      navigate("/member/notifications");
      return;
    }
    
    // For other notification types (announcements, etc.)
    const announcementId = notif.metadata?.announcementId;
    const dest = announcementId
      ? `/member/announcements?highlight=${announcementId}`
      : "/member/announcements";
    navigate(dest);
  };

  if (!routeEnabled) return <Navigate to="/member" replace state={{ disabledModulePath: location.pathname }} />;

  return (
    <AgeAwareProvider>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-56 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 fixed inset-y-0 left-0 z-30">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
          {member.churchLogoUrl ? (
            <img src={member.churchLogoUrl} alt={member.churchName} className="h-8 w-auto mb-1" />
          ) : (
            <div className="h-8 w-8 rounded-full bg-indigo-600 flex items-center justify-center text-white font-bold text-sm mb-1">
              {member.churchName.charAt(0)}
            </div>
          )}
          <p className="font-semibold text-sm truncate">{member.churchName}</p>
        </div>
        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {visibleSidebarNav.map(item => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.exact}
              className={({ isActive }) => cn(
                "flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors",
                isActive
                  ? "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 font-medium"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              )}
            >
              <item.icon className="h-4 w-4 shrink-0" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 font-semibold text-sm shrink-0">
                {member.firstName.charAt(0)}
              </div>
              <p className="text-sm font-medium truncate">{member.firstName} {member.lastName}</p>
            </div>
            <NotificationBell
              notifications={notifications}
              onMarkAllRead={markAllRead}
              onNotificationClick={handleNotificationClick}
              onSeeAll={() => navigate("/member/notifications")}
            />
          </div>
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-slate-500" onClick={signOut}>
            <LogOut className="h-4 w-4" />Sign Out
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 lg:ml-56 flex flex-col min-h-screen">
        {/* Mobile Top Bar */}
        <header className="lg:hidden sticky top-0 z-20 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 h-14 flex items-center justify-between px-4">
          <div className="flex items-center gap-2">
            {member.churchLogoUrl ? (
              <img src={member.churchLogoUrl} alt={member.churchName} className="h-7 w-auto" />
            ) : (
              <div className="h-7 w-7 rounded-full bg-indigo-600 flex items-center justify-center text-white font-bold text-xs">
                {member.churchName.charAt(0)}
              </div>
            )}
            <span className="font-semibold text-sm">{member.churchName}</span>
          </div>
          <NotificationBell
            notifications={notifications}
            onMarkAllRead={markAllRead}
            onNotificationClick={handleNotificationClick}
            placement="down"
            onSeeAll={() => navigate("/member/notifications")}
          />
        </header>

        {/* Page Content */}
        <main className="flex-1 p-4 pb-24 lg:pb-6 overflow-y-auto">
          <Outlet />
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex">
          {visibleTabs.map(tab => {
            const active = currentTab === tab.path;
            return (
              <NavLink
                key={tab.path}
                to={tab.path}
                end={tab.exact}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex-1 flex flex-col items-center justify-center py-2 gap-0.5 min-h-[56px] transition-colors border-t-2",
                  active ? "text-indigo-600 border-indigo-600 font-semibold" : "text-slate-500 dark:text-slate-400 border-transparent"
                )}
              >
                <tab.icon className="h-6 w-6" aria-hidden="true" />
                <span className="text-xs">{tab.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>
    </div>
    </AgeAwareProvider>
  );
}
