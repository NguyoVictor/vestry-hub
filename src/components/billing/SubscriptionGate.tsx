// Shown inside the staff app when the church's subscription needs attention.
import { Link } from "react-router-dom";
import { CreditCard, Lock, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BillingAccess } from "@/lib/billingAccess";
import type { Allowance } from "@/lib/allowances";

export function SubscriptionLockedPanel({ access, isAdmin }: { access: BillingAccess; isAdmin: boolean }) {
  const awaiting = access === "pending_payment";
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="subscription-locked">
      <Lock className="mx-auto h-10 w-10 text-purple-600" />
      <h1 className="mt-4 text-xl font-semibold text-slate-900 dark:text-white">
        {awaiting ? "Activate your church to get started" : "Your subscription has ended"}
      </h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        {awaiting
          ? "Choose a plan and pay the onboarding fee and first month by M-Pesa. Your church's records stay safe in the meantime."
          : "Renew your plan to keep using Vestry Hub. Your church's records are safe and nothing has been deleted."}
      </p>
      {isAdmin ? (
        <Button asChild className="mt-6"><Link to="/settings/billing"><CreditCard className="mr-2 h-4 w-4" />{awaiting ? "Choose a plan" : "Renew now"}</Link></Button>
      ) : (
        <p className="mt-6 text-sm font-medium text-slate-700 dark:text-slate-200">Please ask your church administrator to {awaiting ? "activate" : "renew"} the subscription.</p>
      )}
    </div>
  );
}

export function AllowanceWarningBanner({ items, resetsAt, isAdmin }: { items: Allowance[]; resetsAt?: string | null; isAdmin: boolean }) {
  if (!isAdmin || items.length === 0) return null;
  const out = items.some((a) => a.level === "out");
  const when = resetsAt ? new Date(resetsAt).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : null;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm ${out ? "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"}`} data-testid="allowance-warning">
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4" />
        {items.map((a) => `${a.label}: ${a.used.toLocaleString()} of ${a.limit.toLocaleString()} used${a.level === "out" ? " (used up)" : ""}`).join(" · ")}
        {when ? ` · resets ${when}` : ""}
      </span>
      <Button asChild size="sm" variant="outline" className="h-7"><Link to="/settings/billing">Buy a top-up</Link></Button>
    </div>
  );
}

export function SubscriptionGraceBanner({ daysLeft, isAdmin }: { daysLeft: number; isAdmin: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" data-testid="subscription-grace">
      <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Your subscription period has ended. Renew within {daysLeft} day{daysLeft === 1 ? "" : "s"} to keep access.</span>
      {isAdmin && <Button asChild size="sm" variant="outline" className="h-7"><Link to="/settings/billing">Renew</Link></Button>}
    </div>
  );
}
