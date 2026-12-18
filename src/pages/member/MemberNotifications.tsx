import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { formatDistanceToNow, format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { TABLES, COLS } from "@/lib/schema";
import { PageTransition } from "@/components/ui/PageTransition";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty } from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MemberNotification } from "@/hooks/useNotificationBell";

const PAGE = 30;

// 18 Dec 2026: members had no way to see past notifications; the bell only
// listed unread ones, so a notification vanished once read.
export default function MemberNotifications() {
  const member = useMemberPortal();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(PAGE);

  const { data = [], isLoading, isFetching } = useQuery({
    queryKey: ["member-notifications-history", member.memberId, limit],
    queryFn: async () => {
      const { data, error } = await supabase
        .from(TABLES.NOTIFICATIONS)
        .select("*")
        .eq(COLS.TENANT_ID, member.tenantId)
        .eq(COLS.NOTIF_USER_ID, member.memberId)
        .order("created_at", { ascending: false })
        .limit(limit + 1);
      if (error) throw error;
      return (data ?? []) as MemberNotification[];
    },
  });
  const items = data.slice(0, limit);
  const hasMore = data.length > limit;
  const unreadIds = items.filter((n) => !n.is_read).map((n) => n.id);

  const markRead = useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 0) return;
      const { error } = await supabase
        .from(TABLES.NOTIFICATIONS)
        .update({ [COLS.NOTIF_IS_READ]: true })
        .in(COLS.ID, ids)
        .eq(COLS.TENANT_ID, member.tenantId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["member-notifications", member.memberId] });
      queryClient.invalidateQueries({ queryKey: ["member-notifications-history", member.memberId] });
    },
  });

  const open = (n: MemberNotification) => {
    if (!n.is_read) markRead.mutate([n.id]);
    if (n.type !== "broadcast") {
      const announcementId = n.metadata?.announcementId;
      navigate(announcementId ? `/member/announcements?highlight=${announcementId}` : "/member/announcements");
    }
  };

  return (
    <PageTransition>
      <Helmet><title>Notifications — Vestry</title></Helmet>
      <div className="max-w-lg mx-auto space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Notifications</h1>
          {unreadIds.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => markRead.mutate(unreadIds)} disabled={markRead.isPending}>
              Mark all read
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 w-full rounded-2xl" />)}</div>
        ) : items.length === 0 ? (
          <Empty icon={Bell} title="No notifications yet" description="Messages from your church will appear here." />
        ) : (
          <ul className="space-y-2">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n)}
                  className={cn(
                    "w-full text-left rounded-2xl border px-4 py-3 flex items-start gap-3 transition-colors",
                    n.is_read
                      ? "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
                      : "bg-indigo-50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-900",
                  )}
                >
                  <span className={cn("mt-1.5 h-2 w-2 rounded-full shrink-0", n.is_read ? "bg-transparent" : "bg-indigo-600")} aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                    {n.body && <span className="block text-sm text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-line break-words">{n.body}</span>}
                    {n.created_at && (
                      <span className="block text-xs text-slate-500 mt-1" title={format(new Date(n.created_at), "PPpp")}>
                        {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                        {!n.is_read && <span className="sr-only"> (unread)</span>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {hasMore && (
          <Button variant="ghost" className="w-full" onClick={() => setLimit((l) => l + PAGE)} disabled={isFetching}>
            {isFetching ? "Loading…" : "Show older notifications"}
          </Button>
        )}
      </div>
    </PageTransition>
  );
}
