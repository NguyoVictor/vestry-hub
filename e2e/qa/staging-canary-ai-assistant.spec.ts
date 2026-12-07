/**
 * AI assistant canary (O5 groundwork, 7 Dec). Preview built with VITE_FEATURE_AI=true.
 * Staging has NO AI provider key, so no AI request runs and nothing is counted.
 *   - Church A admin: "Church at a glance" shows the church's own figures (lookups run
 *     as the signed-in person); asking a question shows "AI is not set up yet";
 *   - API: no sign-in -> 401; Church B admin naming Church A -> 403 for both modes;
 *     Church A admin question -> 503 ai_not_configured before anything is counted.
 * DB check afterwards (RECOVERY_STATUS §25): ai_used and the AI request log unchanged.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn, watch } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

async function signInWithKey(page: Page, actor: 'A_ADMIN' | 'B_ADMIN') {
  let apikey = '';
  page.on('request', r => { if (!apikey && new URL(r.url()).hostname.endsWith('.supabase.co')) apikey = r.headers()['apikey'] ?? ''; });
  await signIn(page, actor);
  await expect.poll(() => apikey).not.toBe('');
  return apikey;
}

async function call(page: Page, apikey: string, body: Record<string, unknown>, withAuth = true) {
  return page.evaluate(async ({ apikey, body, withAuth }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const url = `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co/functions/v1/ai-assistant`;
    const headers: Record<string, string> = { apikey, 'Content-Type': 'application/json' };
    if (withAuth) headers.Authorization = `Bearer ${v.access_token}`;
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, code: String((j as { error?: unknown }).error ?? (j as { code?: unknown }).code ?? ''), lookups: (j as { lookups?: { name: string; restricted?: boolean }[] }).lookups ?? null };
  }, { apikey, body, withAuth });
}

test('O5: Church A admin sees own figures; question says AI not set up', async ({ page }) => {
  const w = watch(page);
  const apikey = await signInWithKey(page, 'A_ADMIN');
  await page.goto('/ai-assistant');
  await expect(page.getByRole('heading', { name: 'AI Assistant', exact: true })).toBeVisible();
  for (const n of ['members_overview', 'attendance_trend', 'giving_summary', 'upcoming_events', 'open_requests']) {
    await expect(page.getByTestId(`glance-${n}`)).toBeVisible();
  }
  await expect(page.getByTestId('glance-members_overview')).toContainText('members');
  await expect(page.getByTestId('glance')).not.toContainText('could not be loaded');
  await page.getByLabel('Ask the assistant').fill('How many members do we have?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByTestId('turn-assistant')).toHaveText('AI is not set up yet.');

  const own = await call(page, apikey, { tenant_id: A, mode: 'lookups' });
  expect(own.status).toBe(200);
  expect(own.lookups?.map(l => l.name).sort()).toEqual(['attendance_trend', 'giving_summary', 'members_overview', 'open_requests', 'upcoming_events']);
  expect(own.lookups?.every(l => !l.restricted)).toBe(true);
  expect(await call(page, apikey, { tenant_id: A, question: 'QA-CANARY test' })).toMatchObject({ status: 503, code: 'ai_not_configured' });
  expect(await call(page, apikey, { tenant_id: A, mode: 'lookups' }, false)).toMatchObject({ status: 401 });
  expect(w.pageErrors).toEqual([]);
});

test('O5: Church B admin cannot read Church A figures or ask about them', async ({ page }) => {
  const apikey = await signInWithKey(page, 'B_ADMIN');
  expect(await call(page, apikey, { tenant_id: A, mode: 'lookups' })).toMatchObject({ status: 403, code: 'forbidden' });
  expect(await call(page, apikey, { tenant_id: A, question: 'QA-CANARY test' })).toMatchObject({ status: 403 });
});
