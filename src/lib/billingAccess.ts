// Church billing access (migration 20261128090000, user decisions 28 Nov 2026).
//   legacy          – church created before billing (no subscription row, or never paid
//                     through the new flow): access unchanged.
//   pending_payment – new church: must pay the setup fee + first month to start.
//   active          – paid plan within its period.
//   grace           – period ended less than GRACE_DAYS ago (quotation: payment due within 7 days).
//   lapsed          – period ended more than GRACE_DAYS ago: locked to Billing until renewed.
// This is a usability gate in the browser; payments themselves are verified on the server.

export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

export type BillingAccess = 'legacy' | 'pending_payment' | 'active' | 'grace' | 'lapsed';

export interface SubscriptionLike {
  status?: string | null;
  activated_at?: string | null;
  current_period_end?: string | null;
}

export function billingAccess(sub: SubscriptionLike | null | undefined, now: number = Date.now()): BillingAccess {
  if (!sub) return 'legacy';
  if (sub.status === 'pending_payment') return 'pending_payment';
  if (!sub.activated_at) return 'legacy';
  const end = sub.current_period_end ? Date.parse(sub.current_period_end) : NaN;
  if (!Number.isFinite(end)) return 'active';
  if (now > end + GRACE_DAYS * DAY_MS) return 'lapsed';
  if (now > end) return 'grace';
  return 'active';
}

export const isLocked = (a: BillingAccess) => a === 'pending_payment' || a === 'lapsed';

/** Paths a locked church can still open (billing, plus sign-in/out flows outside AppLayout). */
export const isBillingPath = (pathname: string) => pathname === '/settings/billing' || pathname.startsWith('/settings/billing/');

/** Whole days left before a church in grace is locked (0 when already locked). */
export function graceDaysLeft(sub: SubscriptionLike | null | undefined, now: number = Date.now()): number {
  const end = sub?.current_period_end ? Date.parse(sub.current_period_end) : NaN;
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.ceil((end + GRACE_DAYS * DAY_MS - now) / DAY_MS));
}
