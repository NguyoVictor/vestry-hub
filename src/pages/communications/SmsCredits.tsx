// SMS credits (rebuilt 12 Dec 2026 for Sozuri). Each church buys SMS on its own Sozuri
// account, and Sozuri has no balance API, so the balance is shown on the Sozuri dashboard.
// This panel shows this month's sending from Vestry's own records.
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useChurch } from "@/contexts/ChurchContext";
import { TABLES } from "@/lib/schema";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BarChart3, ExternalLink, Lock, MessageSquare, Wallet, XCircle } from "lucide-react";
import { endOfMonth, format, startOfMonth } from "date-fns";

type SmsStatus = { connected: boolean; project: string | null; sender_id: string | null };

export function SmsCredits() {
  const { tenantId } = useChurch();
  const navigate = useNavigate();

  const { data: status, isLoading } = useQuery<SmsStatus | null>({
    queryKey: ["sms-connection-status", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("sms_connection_status" as never, { p_tenant_id: tenantId } as never);
      if (error) throw error;
      return data as unknown as SmsStatus;
    },
    enabled: !!tenantId,
    staleTime: 60_000,
  });

  const { data: month } = useQuery({
    queryKey: ["sms-monthly-stats", tenantId],
    queryFn: async () => {
      const now = new Date();
      const { data } = await supabase.from(TABLES.SMS_HISTORY).select("recipient_count, delivered_count, failed_count")
        .eq("tenant_id", tenantId).eq("is_test", false)
        .gte("created_at", startOfMonth(now).toISOString()).lte("created_at", endOfMonth(now).toISOString());
      const rows = data ?? [];
      return {
        messages: rows.length,
        sent: rows.reduce((s, r) => s + (r.delivered_count ?? 0), 0),
        failed: rows.reduce((s, r) => s + (r.failed_count ?? 0), 0),
      };
    },
    enabled: !!tenantId && !!status?.connected,
    staleTime: 300_000,
  });

  if (isLoading) return <Skeleton className="h-40 w-full" />;

  if (!status?.connected) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border bg-white p-10 text-center dark:bg-slate-800" data-testid="sms-credits-not-connected">
        <Lock className="h-8 w-8 text-slate-400" />
        <p className="text-base font-semibold">SMS is not connected</p>
        <p className="max-w-sm text-sm text-slate-500">Your church sends SMS from its own Sozuri account. Connect it in Settings to start sending.</p>
        <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={() => navigate("/settings/communications-settings")}>Connect Sozuri</Button>
      </div>
    );
  }

  const tile = "rounded-xl border bg-white p-5 dark:bg-slate-800";
  return (
    <div className="space-y-4" data-testid="sms-credits">
      <div className={tile}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Wallet className="mt-0.5 h-5 w-5 text-orange-500" />
            <div>
              <p className="text-sm font-semibold">SMS balance</p>
              <p className="text-sm text-slate-500">
                Your balance is held on your Sozuri account{status.project ? ` (project ${status.project})` : ""}. Top up and check it on the Sozuri dashboard.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" asChild>
            <a href="https://sozuri.net/login" target="_blank" rel="noopener noreferrer">Open Sozuri <ExternalLink className="ml-1.5 h-3.5 w-3.5" /></a>
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className={tile}><BarChart3 className="h-4 w-4 text-slate-400" /><p className="mt-2 text-2xl font-bold">{month?.messages ?? 0}</p><p className="text-xs text-slate-500">Messages sent in {format(new Date(), "MMMM")}</p></div>
        <div className={tile}><MessageSquare className="h-4 w-4 text-slate-400" /><p className="mt-2 text-2xl font-bold">{month?.sent ?? 0}</p><p className="text-xs text-slate-500">SMS accepted by Sozuri</p></div>
        <div className={tile}><XCircle className="h-4 w-4 text-slate-400" /><p className="mt-2 text-2xl font-bold">{month?.failed ?? 0}</p><p className="text-xs text-slate-500">SMS not sent</p></div>
      </div>
      <p className="text-xs text-slate-500">Sender name: <span className="font-medium">{status.sender_id ?? "–"}</span>. Sozuri charges each part of a message (160 characters) for each recipient.</p>
    </div>
  );
}
