import { useState, useEffect } from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { usePermissions } from '@/hooks/usePermissions';
import { ReadOnlyBanner } from '@/components/shared/ReadOnlyBanner';
import { PermissionButton } from '@/components/shared/PermissionButton';
import { supabase } from "@/integrations/supabase/client";
import { useChurch } from "@/contexts/ChurchContext";
import { TABLES, COLS } from "@/lib/schema";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Bell, MessageSquare, Settings } from "lucide-react";
import { toUserFacingError } from "@/lib/userFacingError";

// ─── Shared UI ────────────────────────────────────────────────────────────────
function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
      {children}
    </div>
  );
}

function CardHeader({ icon: Icon, title, subtitle, action }: {
  icon: React.ElementType; title: string; subtitle: string; action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-50 shrink-0">
          <Icon className="h-5 w-5 text-orange-500" />
        </div>
        <div>
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</p>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

function ToggleRow({ label, description, checked, onChange, disabled, readOnly }: {
  label: string; description: string; checked: boolean;
  onChange: (v: boolean) => void; disabled?: boolean; readOnly?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-t border-slate-100 dark:border-slate-700 first:border-t-0">
      <div>
        <p className={`text-sm font-medium ${disabled || readOnly ? "text-slate-400" : "text-slate-700 dark:text-slate-200"}`}>{label}</p>
        <p className="text-xs text-slate-400 mt-0.5">{description}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled || readOnly}
        className="data-[state=checked]:bg-orange-500 shrink-0"
      />
    </div>
  );
}

function GroupLabel({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 pt-2">
      <span className="text-xs font-semibold text-orange-500 uppercase tracking-wider whitespace-nowrap">{label}</span>
      <div className="flex-1 h-px bg-orange-100 dark:bg-orange-900/30" />
    </div>
  );
}

function Expandable({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div className={`overflow-hidden transition-all duration-300 ease-in-out ${open ? "max-h-[2000px] opacity-100" : "max-h-0 opacity-0"}`}>
      <div className="pt-2 space-y-3">{children}</div>
    </div>
  );
}

// ─── Notification keys ────────────────────────────────────────────────────────
type NotifKey =
  | "notif_event_cancellation" | "notif_event_reminder_1d" | "notif_event_reminder_3d"
  | "notif_event_reminder_7d" | "notif_service_reminder"
  | "notif_donation_confirmation" | "notif_pledge_reminder" | "notif_recurring_donation"
  | "notif_task_assigned" | "notif_task_due_soon" | "notif_task_overdue" | "notif_volunteer_assignment"
  | "notif_appt_confirmation" | "notif_appt_reminder" | "notif_appt_status_change"
  | "notif_group_announcement" | "notif_group_meeting_reminder"
  | "notif_anniversary" | "notif_birthday" | "notif_welcome"
  | "notif_asset_approval" | "notif_asset_return"
  | "notif_service_request"
  | "notif_followup_assignment" | "notif_milestone";

const ALL_NOTIF_KEYS: NotifKey[] = [
  "notif_event_cancellation","notif_event_reminder_1d","notif_event_reminder_3d",
  "notif_event_reminder_7d","notif_service_reminder",
  "notif_donation_confirmation","notif_pledge_reminder","notif_recurring_donation",
  "notif_task_assigned","notif_task_due_soon","notif_task_overdue","notif_volunteer_assignment",
  "notif_appt_confirmation","notif_appt_reminder","notif_appt_status_change",
  "notif_group_announcement","notif_group_meeting_reminder",
  "notif_anniversary","notif_birthday","notif_welcome",
  "notif_asset_approval","notif_asset_return",
  "notif_service_request",
  "notif_followup_assignment","notif_milestone",
];

type NotifState = Record<NotifKey, boolean>;
const DEFAULT_NOTIFS: NotifState = Object.fromEntries(ALL_NOTIF_KEYS.map(k => [k, true])) as NotifState;

// ─── Main page ────────────────────────────────────────────────────────────────
export default function NotificationsSettings() {
  const { tenantId } = useChurch();
  const qc = useQueryClient();
  const { isReadOnly } = usePermissions();
  const readOnly = isReadOnly('church_settings');

  // Card 1
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBlocked, setPushBlocked] = useState(false);

  // Card 2
  const [notifs, setNotifs] = useState<NotifState>(DEFAULT_NOTIFS);

  // Check browser permission on mount
  useEffect(() => {
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted") setPushEnabled(true);
    if (Notification.permission === "denied")  setPushBlocked(true);
  }, []);

  const handlePushToggle = async (val: boolean) => {
    if (!val) { setPushEnabled(false); return; }
    if (!("Notification" in window)) {
      toast.warning("Your browser does not support push notifications");
      return;
    }
    if (Notification.permission === "denied") {
      toast.info("Notifications blocked. You can enable them in your browser settings.");
      setPushBlocked(true);
      return;
    }
    const result = await Notification.requestPermission();
    if (result === "granted") {
      setPushEnabled(true);
      setPushBlocked(false);
      toast.success("Push notifications enabled");
    } else {
      setPushEnabled(false);
      setPushBlocked(result === "denied");
      toast.info("Notifications blocked. You can enable them in your browser settings.");
    }
  };

  const setNotif = (key: NotifKey, val: boolean) =>
    setNotifs(prev => ({ ...prev, [key]: val }));

  // Fetch saved settings
  const { data: tenant, isLoading } = useQuery({
    queryKey: ["tenant-notifications", tenantId],
    queryFn: async () => {
      const cols = [
        "push_notifications_enabled",
        ...ALL_NOTIF_KEYS,
      ].join(",");
      const { data, error } = await supabase
        .from(TABLES.TENANTS)
        .select(cols)
        .eq(COLS.ID, tenantId)
        .single();
      if (error) throw error;
      return data as unknown as Record<string, boolean | string | number | null>;
    },
    enabled: !!tenantId,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!tenant) return;
    if (tenant.push_notifications_enabled) setPushEnabled(true);
    const n: Partial<NotifState> = {};
    for (const k of ALL_NOTIF_KEYS) n[k] = tenant[k] !== false;
    setNotifs({ ...DEFAULT_NOTIFS, ...n });
  }, [tenant]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (readOnly) return;
      const payload: Record<string, unknown> = {
        push_notifications_enabled: pushEnabled,
        ...notifs,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from(TABLES.TENANTS)
        .update(payload as never)
        .eq(COLS.ID, tenantId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tenant-notifications", tenantId] });
      toast.success("Notification settings saved");
    },
    onError: (e: Error) => toast.error(toUserFacingError(e, "Failed to save.")),
  });

  if (isLoading) {
    return (
      <div className="max-w-2xl space-y-4">
        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-xl" />)}
      </div>
    );
  }

  return (
    <>
      <Helmet><title>Notifications — Vestry</title></Helmet>

      {readOnly && <ReadOnlyBanner section="Notification Settings" />}

      <div className="max-w-2xl space-y-5 pb-24">

        {/* ── Card 1: Push Notifications ── */}
        <Card>
          <CardHeader
            icon={Bell}
            title="Push Notifications"
            subtitle="Receive real-time alerts for events, tasks, and important updates"
          />
          <ToggleRow
            label="Enable Push Notifications"
            description="Get notified about events and tasks"
            checked={pushEnabled}
            onChange={handlePushToggle}
            readOnly={readOnly}
          />
          {pushBlocked && (
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ Notifications are blocked in your browser. To enable, update your browser site settings.
            </p>
          )}
        </Card>

        {/* ── Card 2: Push Notification Preferences ── */}
        <Card>
          <CardHeader
            icon={Bell}
            title="Push Notification Preferences"
            subtitle="Configure which push notifications are enabled for your church members"
          />

          <GroupLabel label="Events & Services" />
          <ToggleRow label="Event Cancellation" description="Notify when events are cancelled or changed" checked={notifs.notif_event_cancellation} onChange={v => setNotif("notif_event_cancellation", v)} readOnly={readOnly} />
          <ToggleRow label="Event Reminder (1 day)" description="Notify members 1 day before events" checked={notifs.notif_event_reminder_1d} onChange={v => setNotif("notif_event_reminder_1d", v)} readOnly={readOnly} />
          <ToggleRow label="Event Reminder (3 days)" description="Notify members 3 days before events" checked={notifs.notif_event_reminder_3d} onChange={v => setNotif("notif_event_reminder_3d", v)} readOnly={readOnly} />
          <ToggleRow label="Event Reminder (7 days)" description="Notify members 7 days before events" checked={notifs.notif_event_reminder_7d} onChange={v => setNotif("notif_event_reminder_7d", v)} readOnly={readOnly} />
          <ToggleRow label="Service Reminder" description="Remind members about upcoming services" checked={notifs.notif_service_reminder} onChange={v => setNotif("notif_service_reminder", v)} readOnly={readOnly} />

          <GroupLabel label="Giving & Finance" />
          <ToggleRow label="Donation Confirmation" description="Confirm successful donations" checked={notifs.notif_donation_confirmation} onChange={v => setNotif("notif_donation_confirmation", v)} readOnly={readOnly} />
          <ToggleRow label="Pledge Payment Reminder" description="Remind about outstanding pledges" checked={notifs.notif_pledge_reminder} onChange={v => setNotif("notif_pledge_reminder", v)} readOnly={readOnly} />
          <ToggleRow label="Recurring Donation Processed" description="Notify when recurring donations are processed" checked={notifs.notif_recurring_donation} onChange={v => setNotif("notif_recurring_donation", v)} readOnly={readOnly} />

          <GroupLabel label="Tasks & Assignments" />
          <ToggleRow label="Task Assigned" description="Notify when a new task is assigned" checked={notifs.notif_task_assigned} onChange={v => setNotif("notif_task_assigned", v)} readOnly={readOnly} />
          <ToggleRow label="Task Due Soon" description="Remind about upcoming task deadlines" checked={notifs.notif_task_due_soon} onChange={v => setNotif("notif_task_due_soon", v)} readOnly={readOnly} />
          <ToggleRow label="Task Overdue" description="Alert about overdue tasks" checked={notifs.notif_task_overdue} onChange={v => setNotif("notif_task_overdue", v)} readOnly={readOnly} />
          <ToggleRow label="Volunteer Assignment" description="Notify about volunteer opportunity assignments" checked={notifs.notif_volunteer_assignment} onChange={v => setNotif("notif_volunteer_assignment", v)} readOnly={readOnly} />

          <GroupLabel label="Appointments" />
          <ToggleRow label="Appointment Confirmation" description="Confirm counselling appointments" checked={notifs.notif_appt_confirmation} onChange={v => setNotif("notif_appt_confirmation", v)} readOnly={readOnly} />
          <ToggleRow label="Appointment Reminder" description="Remind about upcoming appointments" checked={notifs.notif_appt_reminder} onChange={v => setNotif("notif_appt_reminder", v)} readOnly={readOnly} />
          <ToggleRow label="Appointment Status Change" description="Notify when appointment status changes" checked={notifs.notif_appt_status_change} onChange={v => setNotif("notif_appt_status_change", v)} readOnly={readOnly} />

          <GroupLabel label="Groups" />
          <ToggleRow label="Group Announcement" description="Notify about new group announcements" checked={notifs.notif_group_announcement} onChange={v => setNotif("notif_group_announcement", v)} readOnly={readOnly} />
          <ToggleRow label="Group Meeting Reminder" description="Remind about group meetings" checked={notifs.notif_group_meeting_reminder} onChange={v => setNotif("notif_group_meeting_reminder", v)} readOnly={readOnly} />

          <GroupLabel label="Personal" />
          <ToggleRow label="Anniversary Greeting" description="Send anniversary greetings" checked={notifs.notif_anniversary} onChange={v => setNotif("notif_anniversary", v)} readOnly={readOnly} />
          <ToggleRow label="Birthday Wishes" description="Send birthday greetings" checked={notifs.notif_birthday} onChange={v => setNotif("notif_birthday", v)} readOnly={readOnly} />
          <ToggleRow label="Welcome Message" description="Welcome new members" checked={notifs.notif_welcome} onChange={v => setNotif("notif_welcome", v)} readOnly={readOnly} />

          <GroupLabel label="Asset Management" />
          <ToggleRow label="Asset Release Approval" description="Notify about asset release decisions" checked={notifs.notif_asset_approval} onChange={v => setNotif("notif_asset_approval", v)} readOnly={readOnly} />
          <ToggleRow label="Asset Return Reminder" description="Remind about asset return dates" checked={notifs.notif_asset_return} onChange={v => setNotif("notif_asset_return", v)} readOnly={readOnly} />

          <GroupLabel label="Service Requests" />
          <ToggleRow label="Service Request Status" description="Notify about service request updates" checked={notifs.notif_service_request} onChange={v => setNotif("notif_service_request", v)} readOnly={readOnly} />

          <GroupLabel label="Discipleship" />
          <ToggleRow label="Follow-up Assignment" description="Notify about new follow-up assignments" checked={notifs.notif_followup_assignment} onChange={v => setNotif("notif_followup_assignment", v)} readOnly={readOnly} />
          <ToggleRow label="Milestone Completion" description="Celebrate discipleship milestones" checked={notifs.notif_milestone} onChange={v => setNotif("notif_milestone", v)} readOnly={readOnly} />
        </Card>

        {/* ── Card 3: SMS (12 Dec 2026: Sozuri, one account per church; set up in Communications Settings) ── */}
        <Card>
          <CardHeader
            icon={MessageSquare}
            title="SMS"
            subtitle="SMS is sent from your church's own Sozuri account"
            action={
              <Link
                to="/settings/communications-settings"
                className="inline-flex items-center gap-1 text-xs font-medium text-orange-600 hover:text-orange-700 border border-orange-200 rounded-lg px-2.5 py-1.5 hover:bg-orange-50 transition-colors shrink-0 whitespace-nowrap"
              >
                SMS settings
              </Link>
            }
          />
        </Card>
      </div>

      {/* Sticky save */}
      <div className="fixed bottom-6 right-6 z-10">
        <PermissionButton
          readOnly={readOnly}
          className="bg-orange-500 hover:bg-orange-600 text-white gap-2 shadow-lg"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
        >
          <Settings className="h-4 w-4" />
          {saveMutation.isPending ? "Saving..." : "Save Settings"}
        </PermissionButton>
      </div>
    </>
  );
}
