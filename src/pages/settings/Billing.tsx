// Billing & subscription (migration 20261128090000). Plans and prices follow the
// Vestry Hub quotation; amounts are read from the server catalog. Payments go to
// Vestry's IntaSend account by M-Pesa and are confirmed only by the server.
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Check, X, Loader2, CreditCard, Users, HardDrive, Mail, Bot, Receipt, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useSubscription } from '@/hooks/useSubscription';
import { useChurch } from '@/contexts/ChurchContext';
import { usePermissions } from '@/hooks/usePermissions';
import { PLANS, ADD_ONS, SELLABLE_PLANS, SETUP_FEE_KES, isUnlimited, type PlanKey } from '@/config/plans';
import { billingAccess, graceDaysLeft } from '@/lib/billingAccess';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';

type Purchase = { productCode: string; title: string; price: number; kind: 'plan' | 'addon' };
type PayState = 'idle' | 'sending' | 'waiting' | 'success' | 'failed' | 'slow';

// The function guard (T17) already puts the server's own message on error.message.
const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;
const kes = (n: number) => `KSh ${Number(n).toLocaleString()}`;
const POLL_MS = 5000, POLL_LIMIT = 36; // ~3 minutes

export default function Billing() {
  const { subscription, limits, usage, isLoading, catalogByCode } = useSubscription();
  const { tenantId } = useChurch();
  const { isAdmin } = usePermissions();
  const qc = useQueryClient();
  const access = billingAccess(subscription as never);
  const sub = subscription as (typeof subscription & { activated_at?: string | null; setup_fee_paid_at?: string | null }) | null | undefined;
  const awaiting = access === 'pending_payment';
  const currentKey = (sub?.plan ?? 'free') as PlanKey;
  const paidPlan = !awaiting && access !== 'legacy' && SELLABLE_PLANS.includes(currentKey as never);

  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [phone, setPhone] = useState('');
  const [payState, setPayState] = useState<PayState>('idle');
  const [payMessage, setPayMessage] = useState('');
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const polls = useRef(0);
  const [tick, setTick] = useState(0);

  const { data: history = [] } = useQuery({
    queryKey: ['billing-history', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from('billing_history')
        .select('id, created_at, description, amount, currency, payment_reference, payment_status')
        .eq('tenant_id', tenantId!).order('created_at', { ascending: false }).limit(24);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!tenantId,
  });

  const price = (code: string, fallback: number) => Number(catalogByCode?.[code]?.amount_kes ?? fallback);
  const setupFee = price('fee_setup', SETUP_FEE_KES);
  const includesSetup = awaiting && !sub?.setup_fee_paid_at;
  const total = purchase ? purchase.price + (purchase.kind === 'plan' && includesSetup ? setupFee : 0) : 0;

  // Poll the server (which asks IntaSend) until the payment is confirmed or fails.
  useEffect(() => {
    if (payState !== 'waiting' || !attemptId) return;
    const t = setTimeout(async () => {
      polls.current += 1;
      const { data, error } = await supabase.functions.invoke('initiate-subscription-stk', { body: { action: 'check', attempt_id: attemptId } });
      if (error) { setPayState('slow'); setPayMessage(errText(error, 'Could not check the payment.')); return; }
      if (data?.status === 'success') {
        setPayState('success');
        await Promise.all([qc.invalidateQueries({ queryKey: ['subscription', tenantId] }), qc.invalidateQueries({ queryKey: ['billing-history', tenantId] })]);
        toast.success('Payment received. Thank you!');
      } else if (data?.status === 'failed' || data?.status === 'cancelled') {
        setPayState('failed');
        setPayMessage(data.status === 'cancelled' ? 'The M-Pesa request was cancelled.' : `The payment did not go through${data?.detail ? `: ${data.detail}` : '.'}`);
      } else if (polls.current >= POLL_LIMIT) {
        setPayState('slow');
        setPayMessage('Still waiting for M-Pesa to confirm. If you paid, check again in a minute.');
      } else {
        setTick((x) => x + 1); // still pending: poll again
      }
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [payState, attemptId, tick, qc, tenantId]);

  if (isLoading) return <div className="p-6"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;

  const open = (p: Purchase) => { setPurchase(p); setPayState('idle'); setPayMessage(''); setAttemptId(null); polls.current = 0; };

  const pay = async () => {
    if (!purchase) return;
    setPayState('sending');
    const { data, error } = await supabase.functions.invoke('initiate-subscription-stk', { body: { action: 'start', product_code: purchase.productCode, phone } });
    if (error) { setPayState('failed'); setPayMessage(errText(error, 'Could not start the M-Pesa payment.')); return; }
    if (data?.scheduled_downgrade) {
      setPayState('success');
      setPayMessage(`Your plan changes on ${format(new Date(data.effective_at), 'd MMM yyyy')}.`);
      await qc.invalidateQueries({ queryKey: ['subscription', tenantId] });
      return;
    }
    setAttemptId(data.attempt_id);
    polls.current = 0;
    setPayState('waiting');
    setPayMessage(`Check your phone and enter your M-Pesa PIN to pay ${kes(data.amount_kes)} (plus the M-Pesa fee).`);
  };

  const usageItems = [
    { label: 'Members', used: usage.members, limit: limits.members, icon: Users },
    { label: 'Storage', used: usage.storage_gb, limit: limits.storage_gb, icon: HardDrive, unit: 'GB' },
    { label: 'Emails this month', used: usage.email, limit: limits.email, icon: Mail },
    { label: 'AI requests this month', used: usage.ai, limit: limits.ai, icon: Bot },
  ];

  return (
    <div className="space-y-6 p-6 font-jakarta">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Billing & Subscription</h1>
        <p className="mt-0.5 text-sm text-slate-500">Prices include VAT. Pay by M-Pesa; the M-Pesa processing fee is added at payment.</p>
      </div>

      {/* Status */}
      <Card data-testid="billing-status" data-access={access}>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          {awaiting ? (
            <div>
              <p className="text-lg font-semibold text-slate-900 dark:text-white">Activate your church</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">Choose a plan below. Your first payment is the onboarding and setup fee ({kes(setupFee)}) plus the first month.</p>
            </div>
          ) : access === 'legacy' ? (
            <div>
              <p className="text-lg font-semibold text-slate-900 dark:text-white">Legacy account</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">Your church's current access is unchanged. You can move to one of the plans below at any time.</p>
            </div>
          ) : (
            <>
              <div>
                <p className="text-lg font-semibold text-slate-900 dark:text-white">{PLANS[currentKey]?.name ?? currentKey} plan</p>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {access === 'active' && sub?.current_period_end && <>Paid until {format(new Date(sub.current_period_end), 'd MMM yyyy')}.</>}
                  {access === 'grace' && <>Your period has ended. Renew within {graceDaysLeft(sub as never)} day(s) to keep access.</>}
                  {access === 'lapsed' && <>Your subscription has ended. Renew to continue using Vestry Hub.</>}
                  {sub?.pending_plan && <> Changes to {PLANS[sub.pending_plan as PlanKey]?.name ?? sub.pending_plan} on {sub.downgrade_effective_at ? format(new Date(sub.downgrade_effective_at), 'd MMM yyyy') : 'the next billing date'}.</>}
                </p>
              </div>
              {isAdmin && paidPlan && (
                <Button data-testid="renew-plan" onClick={() => open({ productCode: PLANS[currentKey].productCode, title: `${PLANS[currentKey].name} plan: one month`, price: price(PLANS[currentKey].productCode, PLANS[currentKey].price), kind: 'plan' })}>
                  <CreditCard className="mr-2 h-4 w-4" />Pay next month
                </Button>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Plans */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {SELLABLE_PLANS.map((key) => {
          const p = PLANS[key];
          const amount = price(p.productCode, p.price);
          const isCurrent = paidPlan && currentKey === key;
          return (
            <Card key={key} data-testid={`plan-card-${key}`} className={isCurrent ? 'ring-2' : ''} style={isCurrent ? ({ '--tw-ring-color': p.color } as React.CSSProperties) : undefined}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle style={{ color: p.color }}>{p.name}</CardTitle>
                  {isCurrent && <Badge style={{ backgroundColor: p.color }} className="text-white">Current</Badge>}
                </div>
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{kes(amount)}<span className="text-sm font-normal text-slate-500"> / month</span></p>
                <p className="text-xs text-slate-500">{p.bestFor}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-1.5">
                  {p.features.map((f) => <li key={f} className="flex gap-2 text-sm text-slate-700 dark:text-slate-300"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />{f}</li>)}
                  {p.excluded.map((f) => <li key={f} className="flex gap-2 text-sm text-slate-400"><X className="mt-0.5 h-4 w-4 shrink-0" />{f}</li>)}
                </ul>
                {isAdmin && !isCurrent && (
                  <Button className="w-full" variant={awaiting ? 'default' : 'outline'} onClick={() => open({ productCode: p.productCode, title: `${p.name} plan: one month`, price: amount, kind: 'plan' })}>
                    {awaiting ? `Activate with ${p.name}` : `Switch to ${p.name}`}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Usage */}
      {!awaiting && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {usageItems.map((u) => {
            const unlimited = isUnlimited(u.limit);
            const pct = !unlimited && u.limit > 0 ? Math.min(100, (u.used / u.limit) * 100) : 0;
            return (
              <Card key={u.label}><CardContent className="space-y-2 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white"><u.icon className="h-4 w-4 text-slate-500" />{u.label}</div>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {u.unit ? `${Number(u.used).toLocaleString(undefined, { maximumFractionDigits: 2 })} GB` : Number(u.used).toLocaleString()}
                  {' of '}{unlimited ? 'unlimited' : u.limit > 0 ? `${u.limit.toLocaleString()}${u.unit ? ' GB' : ''}` : 'not included'}
                </p>
                {!unlimited && u.limit > 0 && <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className={`h-full ${pct < 80 ? 'bg-emerald-500' : 'bg-red-500'}`} style={{ width: `${pct}%` }} /></div>}
              </CardContent></Card>
            );
          })}
        </div>
      )}

      {/* Top-ups */}
      {isAdmin && paidPlan && (
        <div>
          <h3 className="mb-1 text-lg font-semibold text-slate-900 dark:text-white">Top-ups</h3>
          <p className="mb-3 text-sm text-slate-500">For when you reach this month's allowance. A top-up is used after the monthly allowance, and what is left of it carries over; unused monthly allowance does not.</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {ADD_ONS.filter((a) => Number((sub as Record<string, unknown> | null | undefined)?.[a.key === 'ai_addons' ? 'ai_credits' : 'email_credits'] ?? 0) > 0).map((a) => (
              <Card key={a.key}><CardContent className="flex items-center justify-between gap-3 p-4">
                <div><p className="font-medium text-slate-900 dark:text-white">{a.icon} {a.label}</p><p className="text-sm text-slate-500">{a.unit}: {kes(price(a.productCode, a.price))}</p></div>
                <Button variant="outline" onClick={() => open({ productCode: a.productCode, title: `${a.label} (${a.unit})`, price: price(a.productCode, a.price), kind: 'addon' })}>Buy</Button>
              </CardContent></Card>
            ))}
          </div>
        </div>
      )}

      {/* History */}
      <div data-testid="billing-history">
        <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-white"><Receipt className="h-5 w-5" />Payment history</h3>
        <Card><CardContent className="p-0">
          {history.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">No payments yet.</p> : (
            <table className="w-full text-sm">
              <tbody>{history.map((h) => (
                <tr key={h.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                  <td className="p-3 text-slate-500">{format(new Date(h.created_at), 'd MMM yyyy')}</td>
                  <td className="p-3 text-slate-900 dark:text-white">{h.description}</td>
                  <td className="p-3 text-right font-medium">{kes(Number(h.amount))}</td>
                  <td className="hidden p-3 text-slate-500 md:table-cell">{h.payment_reference ?? ''}</td>
                </tr>))}</tbody>
            </table>)}
        </CardContent></Card>
      </div>

      {/* Payment dialog */}
      <Dialog open={!!purchase} onOpenChange={(o) => { if (!o && payState !== 'sending') setPurchase(null); }}>
        <DialogContent className="max-w-md" data-testid="pay-dialog">
          <DialogHeader>
            <DialogTitle>Pay by M-Pesa</DialogTitle>
            <DialogDescription>Payments go to Vestry Hub through IntaSend.</DialogDescription>
          </DialogHeader>
          {purchase && (
            <div className="space-y-4">
              <div className="space-y-1 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-800">
                <div className="flex justify-between"><span>{purchase.title}</span><span>{kes(purchase.price)}</span></div>
                {purchase.kind === 'plan' && includesSetup && <div className="flex justify-between"><span>Onboarding and setup fee</span><span>{kes(setupFee)}</span></div>}
                <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold dark:border-slate-700"><span>Total (VAT inclusive)</span><span data-testid="pay-total">{kes(total)}</span></div>
                <p className="pt-1 text-xs text-slate-500">IntaSend adds its M-Pesa processing fee (about 3%) to the amount on your phone.</p>
              </div>
              {(payState === 'idle' || payState === 'failed') && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="billing-phone">M-Pesa number</Label>
                    <Input id="billing-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0712 345 678" inputMode="tel" />
                  </div>
                  {payState === 'failed' && <p className="text-sm text-red-600">{payMessage}</p>}
                  <Button className="w-full bg-green-600 text-white hover:bg-green-700" disabled={!phone.trim()} onClick={pay}><Smartphone className="mr-2 h-4 w-4" />Send M-Pesa prompt</Button>
                </>
              )}
              {payState === 'sending' && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Sending the M-Pesa prompt…</p>}
              {payState === 'waiting' && <p className="flex items-center gap-2 text-sm" data-testid="pay-waiting"><Loader2 className="h-4 w-4 animate-spin" />{payMessage}</p>}
              {payState === 'slow' && (
                <div className="space-y-2">
                  <p className="text-sm text-amber-700">{payMessage}</p>
                  <Button variant="outline" className="w-full" onClick={() => { polls.current = 0; setPayState('waiting'); }}>Check again</Button>
                </div>
              )}
              {payState === 'success' && (
                <div className="space-y-2 text-center" data-testid="pay-success">
                  <Check className="mx-auto h-8 w-8 text-emerald-500" />
                  <p className="text-sm font-medium">{payMessage || 'Payment received. Thank you!'}</p>
                  <Button className="w-full" onClick={() => setPurchase(null)}>Done</Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
