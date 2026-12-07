/**
 * Sermon engagement canary (7 Dec, migration 20261207090000). Church A admin publishes a
 * QA-CANARY sermon; a signed-out visitor opens its public page and the view is recorded and
 * counted (before the fix, views were refused and the counter never moved); Church B admin
 * sees neither the views nor the sermon's reactions; the admin's Sermons page loads cleanly;
 * the sermon is deleted (its views go with it). Member reactions, bookmarks and notes need a
 * portal sign-in code, so they are covered by the rolled-back database test (§25 M4).
 */
import { expect, test, type Page } from '@playwright/test';
import { CANARY_TAG, scopeBypassToPreview, signIn, watch } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const title = `${CANARY_TAG} engagement`;
test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

async function rest(page: Page, apikey: string, method: string, pathAndQuery: string, body?: unknown) {
  return page.evaluate(async ({ apikey, method, pathAndQuery, body }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const base = `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co/rest/v1`;
    const r = await fetch(`${base}/${pathAndQuery}`, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${v.access_token}`, apikey, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, data: (Array.isArray(j) ? j : []) as Record<string, unknown>[] };
  }, { apikey, method, pathAndQuery, body });
}

async function signInWithKey(page: Page, actor: 'A_ADMIN' | 'B_ADMIN') {
  let apikey = '';
  page.on('request', r => { if (!apikey && new URL(r.url()).hostname.endsWith('.supabase.co')) apikey = r.headers()['apikey'] ?? ''; });
  await signIn(page, actor);
  await expect.poll(() => apikey).not.toBe('');
  return apikey;
}

test('a visitor\'s view of a published sermon is recorded and counted; Church B sees nothing', async ({ page, browser }, testInfo) => {
  const w = watch(page);
  const key = await signInWithKey(page, 'A_ADMIN');
  const created = await rest(page, key, 'POST', 'sermons', { tenant_id: A, title, is_published: true, view_count: 0, notes: 'One. Two.' });
  expect(created.status).toBe(201);
  const id = String(created.data[0].id);

  try {
    // Signed-out visitor
    const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL, serviceWorkers: 'block' });
    const visitor = await ctx.newPage();
    await scopeBypassToPreview(visitor);
    const viewPost = visitor.waitForResponse(r => r.url().includes('/rest/v1/sermon_views') && r.request().method() === 'POST');
    await visitor.goto(`/sermons/${A}/${id}`);
    await expect(visitor.getByText(title).first()).toBeVisible({ timeout: 30_000 });
    expect((await viewPost).status()).toBe(201);
    await ctx.close();

    const views = `sermon_views?select=id,member_id&sermon_id=eq.${id}`;
    await expect.poll(async () => (await rest(page, key, 'GET', views)).data.length).toBe(1);
    const after = await rest(page, key, 'GET', `sermons?select=view_count&id=eq.${id}`);
    expect(after.data[0].view_count).toBe(1);

    // Church B admin: no views, no reactions of Church A's sermon
    const ctxB = await browser.newContext({ baseURL: testInfo.project.use.baseURL, serviceWorkers: 'block' });
    const other = await ctxB.newPage();
    await scopeBypassToPreview(other);
    const keyB = await signInWithKey(other, 'B_ADMIN');
    expect((await rest(other, keyB, 'GET', views)).data.length).toBe(0);
    expect((await rest(other, keyB, 'GET', `sermon_reactions?select=id&tenant_id=eq.${A}`)).data.length).toBe(0);
    await ctxB.close();

    // Admin's Sermons page (reads reactions for the counts) loads without errors.
    await page.goto('/sermons');
    await expect(page.locator('tr').filter({ hasText: title })).toBeVisible({ timeout: 30_000 });
    expect(w.failures.filter(f => /sermon_reactions|sermon_views/.test(f))).toEqual([]);
    expect(w.pageErrors).toEqual([]);
  } finally {
    const del = await rest(page, key, 'DELETE', `sermons?id=eq.${id}`);
    expect(del.data.length).toBe(1);
  }
});
