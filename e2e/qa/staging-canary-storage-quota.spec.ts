/**
 * O6 storage limit canary (28 Nov). Setup (SQL, staging only): Church A gets a
 * temporary PAID Pro row whose storage limit is already used up. Removed after.
 * Uploads straight to the Storage API with the admin's own session (the way any
 * browser could, skipping the app's own size check): the database must refuse it.
 * Nothing is stored when it is refused.
 */
import { expect, test } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const SUPABASE = 'https://xwbajophstetbnnemsyq.supabase.co';

test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

test('paid church over its storage limit: direct upload to Storage is refused by the database', async ({ page }) => {
  // The app's own requests carry the public anon key; reuse it instead of storing it here.
  const apiRequest = page.waitForRequest((r) => r.url().startsWith(SUPABASE) && !!r.headers()['apikey']);
  await signIn(page, 'A_ADMIN');
  const apikey = (await apiRequest).headers()['apikey'];
  const result = await page.evaluate(async ({ base, key, tenant }) => {
    const raw = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    const token = raw ? JSON.parse(localStorage.getItem(raw) ?? '{}').access_token : '';
    const res = await fetch(`${base}/storage/v1/object/church-logos/${tenant}/qa-canary-o6.png`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'image/png', 'x-upsert': 'false' },
      body: new Blob([new Uint8Array(512)], { type: 'image/png' }),
    });
    return { status: res.status, body: await res.text(), hadToken: !!token };
  }, { base: SUPABASE, key: apikey, tenant: A });
  expect(result.hadToken).toBe(true);
  expect(result.status, result.body).toBeGreaterThanOrEqual(400);
  expect(result.body).toMatch(/row-level security/i);
  console.log(`storage refusal: HTTP ${result.status} ${result.body.slice(0, 200)}`);
});
