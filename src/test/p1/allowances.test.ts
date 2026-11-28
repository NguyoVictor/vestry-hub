import { describe, expect, it } from 'vitest';
import { allowances, needsWarning } from '@/lib/allowances';

describe('monthly allowances (20261128120000)', () => {
  it('a plan without email or AI has no allowances to warn about', () => {
    expect(allowances(null)).toEqual([]);
    expect(allowances({ email_credits: 0, ai_credits: 0, email_used: 50 })).toEqual([]);
  });
  it('Pro: warns at 80%, flags used up, counts top-ups and queued emails', () => {
    const pro = { email_credits: 3000, email_addons: 0, email_used: 2000, email_reserved: 0, ai_credits: 300, ai_addons: 0, ai_used: 100 };
    expect(needsWarning(allowances(pro))).toEqual([]);
    const busy = allowances({ ...pro, email_used: 2300, email_reserved: 100, ai_used: 300 });
    expect(busy.map((a) => [a.key, a.level])).toEqual([['email', 'low'], ['ai', 'out']]);
    const topped = allowances({ ...pro, ai_used: 300, ai_addons: 20 });
    expect(topped.find((a) => a.key === 'ai')).toMatchObject({ limit: 320, level: 'low' });
  });
  it('Growth has email only', () => {
    expect(allowances({ email_credits: 1000, ai_credits: 0, ai_addons: 20 }).map((a) => a.key)).toEqual(['email']);
  });
});
