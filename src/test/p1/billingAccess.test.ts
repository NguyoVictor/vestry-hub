import { describe, expect, it } from 'vitest';
import { billingAccess, graceDaysLeft, isBillingPath, isLocked } from '@/lib/billingAccess';

const DAY = 86_400_000;
const now = Date.parse('2026-12-01T12:00:00Z');
const iso = (offsetDays: number) => new Date(now + offsetDays * DAY).toISOString();

describe('billing access (20261128090000)', () => {
  it('leaves churches created before billing unchanged', () => {
    expect(billingAccess(null, now)).toBe('legacy');
    expect(billingAccess({ status: 'active', activated_at: null, current_period_end: iso(-90) }, now)).toBe('legacy');
    expect(isLocked('legacy')).toBe(false);
  });
  it('locks a new church until it pays', () => {
    expect(billingAccess({ status: 'pending_payment' }, now)).toBe('pending_payment');
    expect(isLocked('pending_payment')).toBe(true);
  });
  it('active within the period, 7-day grace after, then lapsed', () => {
    const paid = { status: 'active', activated_at: iso(-40) };
    expect(billingAccess({ ...paid, current_period_end: iso(5) }, now)).toBe('active');
    expect(billingAccess({ ...paid, current_period_end: iso(-3) }, now)).toBe('grace');
    expect(graceDaysLeft({ ...paid, current_period_end: iso(-3) }, now)).toBe(4);
    expect(billingAccess({ ...paid, current_period_end: iso(-8) }, now)).toBe('lapsed');
    expect(isLocked('grace')).toBe(false);
    expect(isLocked('lapsed')).toBe(true);
  });
  it('only the billing page stays open while locked', () => {
    expect(isBillingPath('/settings/billing')).toBe(true);
    expect(isBillingPath('/settings/billingx')).toBe(false);
    expect(isBillingPath('/dashboard')).toBe(false);
  });
});
