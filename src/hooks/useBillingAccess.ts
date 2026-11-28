import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useChurch } from '@/contexts/ChurchContext';
import { TABLES } from '@/lib/schema';
import { billingAccess, graceDaysLeft, isLocked } from '@/lib/billingAccess';
import { allowances, needsWarning } from '@/lib/allowances';

/** Light-weight billing gate; shares the ['subscription', tenantId] cache with useSubscription. */
export function useBillingAccess() {
  const { tenantId } = useChurch();
  const { data: subscription, isLoading } = useQuery({
    queryKey: ['subscription', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from(TABLES.TENANT_SUBSCRIPTIONS).select('*').eq('tenant_id', tenantId).maybeSingle();
      return data;
    },
    enabled: !!tenantId,
    staleTime: 30_000,
  });
  const access = billingAccess(subscription as never);
  return {
    subscription, isLoading, access,
    locked: !isLoading && isLocked(access),
    graceDaysLeft: graceDaysLeft(subscription as never),
    allowanceWarnings: needsWarning(allowances(subscription as never)),
    usageResetsAt: (subscription as { usage_resets_at?: string | null } | null | undefined)?.usage_resets_at ?? null,
  };
}
