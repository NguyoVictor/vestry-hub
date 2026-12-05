/**
 * Media permission canary (5 Dec, migration 20261205100000). Church A admin creates a
 * QA sermon (unpublished) and a custom role with Media = No access, gives it to A-STAFF;
 * A-STAFF can then neither see nor add sermons through the API; Church B admin never sees
 * Church A's sermon. The admin removes the role and deletes the sermon. QA-CANARY tagged.
 */
import { expect, test, type Page } from '@playwright/test';
import { CANARY_TAG, signIn, watch } from './staging-canary-helpers';

test.describe.configure({ mode: 'serial' });
const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const roleName = `${CANARY_TAG} No media`.slice(0, 60);
const sermonTitle = `${CANARY_TAG} sermon`;
const settle = (p: Page) => p.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
const staffEmail = () => process.env.E2E_A_STAFF_EMAIL!;

/** REST call from the page with the signed-in person's session. */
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
    return { status: r.status, rows: Array.isArray(j) ? j.length : -1 };
  }, { apikey, method, pathAndQuery, body });
}

async function signInWithKey(page: Page, actor: 'A_ADMIN' | 'A_STAFF' | 'B_ADMIN') {
  let apikey = '';
  page.on('request', r => { if (!apikey && new URL(r.url()).hostname.endsWith('.supabase.co')) apikey = r.headers()['apikey'] ?? ''; });
  await signIn(page, actor);
  await expect.poll(() => apikey).not.toBe('');
  return apikey;
}

async function openEditStaff(page: Page) {
  await page.goto('/settings/users');
  await settle(page);
  const row = page.locator('tr').filter({ hasText: staffEmail() }).first();
  await row.locator('button[title="Edit user"]').click();
  return page.getByRole('dialog');
}

const sermonQuery = `sermons?select=id&tenant_id=eq.${A}&title=eq.${encodeURIComponent(sermonTitle)}`;

test('admin adds a QA sermon and a role with Media = No access for staff', async ({ page }) => {
  const w = watch(page);
  const key = await signInWithKey(page, 'A_ADMIN');
  const created = await rest(page, key, 'POST', 'sermons', { tenant_id: A, title: sermonTitle, is_published: false });
  expect(created.status).toBe(201);

  await page.goto('/settings/users');
  await settle(page);
  await page.getByRole('tab', { name: 'Roles' }).click();
  await page.getByRole('button', { name: 'Add Role' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByPlaceholder('e.g. Worship Leader').fill(roleName);
  await dlg.getByRole('combobox', { name: 'Media access' }).click();
  await page.getByRole('option', { name: 'No access' }).click();
  await dlg.getByRole('button', { name: 'Create Role' }).click();
  await expect(dlg).toBeHidden();
  const card = page.locator('div').filter({ hasText: roleName }).getByTestId('role-access-summary').first();
  await expect(card).toHaveText('Media: No access');

  const edit = await openEditStaff(page);
  await edit.getByRole('checkbox', { name: `Custom role ${roleName}` }).check();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Roles updated' }).first()).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});

test('staff with Media = No access cannot see or add sermons; Church B never sees it', async ({ page, browser }, testInfo) => {
  const key = await signInWithKey(page, 'A_STAFF');
  expect((await rest(page, key, 'GET', sermonQuery)).rows).toBe(0);
  const add = await rest(page, key, 'POST', 'sermons', { tenant_id: A, title: `${sermonTitle} by staff` });
  expect(add.status).toBeGreaterThanOrEqual(400);

  const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL, extraHTTPHeaders: testInfo.project.use.extraHTTPHeaders, serviceWorkers: 'block' });
  const other = await ctx.newPage();
  const keyB = await signInWithKey(other, 'B_ADMIN');
  expect((await rest(other, keyB, 'GET', sermonQuery)).rows).toBe(0);
  await ctx.close();
});

test('admin removes the role (staff sees the sermon again) and deletes the sermon', async ({ page, browser }, testInfo) => {
  const key = await signInWithKey(page, 'A_ADMIN');
  const edit = await openEditStaff(page);
  const box = edit.getByRole('checkbox', { name: `Custom role ${roleName}` });
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Roles updated' }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Roles' }).click();
  const roleCard = page.locator('div.rounded-xl').filter({ hasText: roleName }).first();
  await roleCard.locator('button').nth(1).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('div.rounded-xl').filter({ hasText: roleName })).toHaveCount(0);

  const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL, extraHTTPHeaders: testInfo.project.use.extraHTTPHeaders, serviceWorkers: 'block' });
  const staff = await ctx.newPage();
  const keyS = await signInWithKey(staff, 'A_STAFF');
  expect((await rest(staff, keyS, 'GET', sermonQuery)).rows).toBe(1);
  await ctx.close();

  const del = await rest(page, key, 'DELETE', sermonQuery);
  expect(del.rows).toBe(1);
});
