import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { toUserFacingError } from "@/lib/userFacingError";
import { LAUNCH_FEATURES } from "@/config/launchFlags";
import { registerPushDevice } from "@/hooks/useFcmToken";
import { pushProblemMessage } from "@/lib/firebase";

export default function MemberSettings() {
  const member = useMemberPortal();
  const navigate = useNavigate();
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [pushState, setPushState] = useState<"idle" | "working" | "on">(
    typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted" ? "on" : "idle",
  );

  // 18 Dec 2026: push is turned on from a tap; iPhone and Chrome ignore
  // permission requests made when a page opens.
  const turnOnPush = async () => {
    setPushState("working");
    const result = await registerPushDevice(member.memberId, member.tenantId, true);
    if (result.ok) {
      setPushState("on");
      toast.success("Notifications are on for this device.");
      return;
    }
    setPushState("idle");
    toast.error(result.problem === "rejected"
      ? "Could not save this device. Please sign in again and retry."
      : pushProblemMessage(result.problem ?? "error"));
  };
  const [notifPrefs, setNotifPrefs] = useState({
    inapp_announcements: true,
    inapp_event_reminders: true,
    inapp_messages: true,
    email_giving_receipts: true,
    email_weekly_digest_member: false,
  });

  const signOut = () => {
    localStorage.removeItem("member_session");
    navigate("/member/login");
  };

  const handleEmailChange = async (newEmail: string) => {
    if (!newEmail || !newEmail.includes('@')) {
      toast.error('Please enter a valid email address');
      return;
    }
    setSavingEmail(true);
    try {
      // 1. Update Supabase Auth email
      const { error: authError } = await supabase.auth.updateUser({ email: newEmail });
      if (authError) throw authError;

      // 2. Update members table
      const { error: memberError } = await supabase
        .from('members')
        .update({ email: newEmail })
        .eq('id', member.memberId);
      if (memberError) throw memberError;

      // 3. Update users table if this member is also an admin
      await supabase
        .from('users')
        .update({ email: newEmail })
        .eq('id', member.userId);
      // No error check — member may not have a users record

      toast.success('Confirmation sent to both your old and new email. Check both inboxes.');
      setNewEmail('');
    } catch (error: unknown) {
      toast.error(toUserFacingError(error, 'Failed to update email'));
    } finally {
      setSavingEmail(false);
    }
  };

  const deleteAccount = useMutation({
    mutationFn: async () => {
      await supabase.from("members").update({ status: "inactive" }).eq("id", member.memberId);
    },
    onSuccess: () => {
      localStorage.removeItem("member_session");
      navigate("/member/login");
    },
    onError: () => toast.error("Failed to deactivate account"),
  });

  return (
    <>
      <Helmet><title>Settings — Vestry</title></Helmet>
      <div className="max-w-lg mx-auto space-y-5">
        <h1 className="text-2xl font-bold">Settings</h1>

        {/* Push notifications on this device */}
        {LAUNCH_FEATURES.push && (
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="text-base">Notifications on this device</CardTitle>
              <CardDescription>
                Get church announcements on this phone or computer, even when Vestry is closed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={turnOnPush} disabled={pushState === "working"} variant={pushState === "on" ? "outline" : "default"}>
                {pushState === "working" ? "Turning on…" : pushState === "on" ? "On: tap to refresh" : "Turn on notifications"}
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Notifications */}
        <Card className="rounded-2xl">
          <CardHeader><CardTitle className="text-base">Notifications</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {[
              { key: "inapp_announcements", label: "Announcements", sub: "In-app" },
              { key: "inapp_event_reminders", label: "Event Reminders", sub: "In-app" },
              { key: "inapp_messages", label: "Message Notifications", sub: "In-app" },
              { key: "email_giving_receipts", label: "Giving Receipts", sub: "Email" },
              { key: "email_weekly_digest_member", label: "Weekly Digest", sub: "Email" },
            ].map(({ key, label, sub }) => (
              <div key={key} className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-xs text-muted-foreground">{sub}</p>
                </div>
                <Switch
                  checked={notifPrefs[key as keyof typeof notifPrefs]}
                  onCheckedChange={v => setNotifPrefs(p => ({ ...p, [key]: v }))}
                />
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Change Email Address */}
        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle className="text-base">Change Email Address</CardTitle>
            <CardDescription>
              Update the email address you use to access your church portal
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>New Email Address</Label>
              <Input
                type="email"
                placeholder="Enter new email address"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            </div>
            <Button
              onClick={() => handleEmailChange(newEmail)}
              disabled={savingEmail || !newEmail}
              className="w-full bg-orange-500 hover:bg-orange-600 text-white rounded-xl"
            >
              {savingEmail ? 'Updating...' : 'Update Email'}
            </Button>
          </CardContent>
        </Card>

        {/* Sign Out */}
        <Card className="rounded-2xl">
          <CardContent className="p-4">
            <Button variant="outline" className="w-full h-11 rounded-full" onClick={signOut}>
              Sign Out
            </Button>
          </CardContent>
        </Card>

        {/* Danger Zone */}
        <Card className="rounded-2xl border-red-200 dark:border-red-900">
          <CardHeader><CardTitle className="text-base text-red-600">Danger Zone</CardTitle></CardHeader>
          <CardContent>
            <Button variant="destructive" className="w-full h-11 rounded-full" onClick={() => setDeleteDialog(true)}>
              Deactivate Account
            </Button>
          </CardContent>
        </Card>

        <Dialog open={deleteDialog} onOpenChange={setDeleteDialog}>
          <DialogContent>
            <DialogHeader><DialogTitle>Deactivate Account?</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">
              This will deactivate your membership. Contact your church admin to reactivate.
            </p>
            <div className="flex gap-3 mt-2">
              <Button variant="outline" className="flex-1" onClick={() => setDeleteDialog(false)}>Cancel</Button>
              <Button variant="destructive" className="flex-1" onClick={() => deleteAccount.mutate()} disabled={deleteAccount.isPending}>
                {deleteAccount.isPending ? "Deactivating..." : "Deactivate"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
