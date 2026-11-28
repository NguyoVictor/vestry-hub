// Monthly email / AI allowances (migration 20261128120000). The server enforces the
// limits; this only decides what to tell admins ("we notify you before you reach
// your limit", quotation section 5).

export const WARN_AT = 0.8;

export type AllowanceLevel = 'ok' | 'low' | 'out';
export interface Allowance { key: 'email' | 'ai'; label: string; used: number; limit: number; level: AllowanceLevel }

interface SubLike {
  email_credits?: number | null; email_addons?: number | null; email_used?: number | null; email_reserved?: number | null;
  ai_credits?: number | null; ai_addons?: number | null; ai_used?: number | null;
}

const n = (v: number | null | undefined) => Number(v ?? 0) || 0;

function level(used: number, limit: number): AllowanceLevel {
  if (used >= limit) return 'out';
  return used >= limit * WARN_AT ? 'low' : 'ok';
}

/** Allowances included in the church's plan (a plan without email or AI has none). */
export function allowances(sub: SubLike | null | undefined): Allowance[] {
  if (!sub) return [];
  const out: Allowance[] = [];
  if (n(sub.email_credits) > 0) {
    const limit = n(sub.email_credits) + n(sub.email_addons);
    const used = n(sub.email_used) + n(sub.email_reserved);
    out.push({ key: 'email', label: 'Emails', used, limit, level: level(used, limit) });
  }
  if (n(sub.ai_credits) > 0) {
    const limit = n(sub.ai_credits) + n(sub.ai_addons);
    const used = n(sub.ai_used);
    out.push({ key: 'ai', label: 'AI requests', used, limit, level: level(used, limit) });
  }
  return out;
}

export const needsWarning = (list: Allowance[]) => list.filter((a) => a.level !== 'ok');
