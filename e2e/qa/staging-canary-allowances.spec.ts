/**
 * O1 monthly allowances canary (28 Nov). Setup (SQL, staging only): Church A gets a
 * temporary paid Pro row with 2,500 of 3,000 emails used. Removed after the run.
 * No payment is sent.
 */
import { expect, test } from '@playwright/test';
import { scopeBypassToPreview, signIn, watch } from './staging-canary-helpers';

test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

test('Church A admin (Pro, 2,500 of 3,000 emails): warned before the limit, AI top-up offered', async ({ page }) => {
  const w = watch(page);
  await signIn(page, 'A_ADMIN');
  await page.goto('/dashboard');
  const banner = page.getByTestId('allowance-warning');
  await expect(banner).toContainText('Emails: 2,500 of 3,000 used', { timeout: 30_000 });
  await expect(banner).not.toContainText('AI requests');
  await banner.getByRole('link', { name: 'Buy a top-up' }).click();
  await expect(page).toHaveURL(/\/settings\/billing/);
  await expect(page.getByTestId('billing-status')).toHaveAttribute('data-access', 'active', { timeout: 30_000 });
  await expect(page.getByText('Extra AI Requests')).toBeVisible();
  await expect(page.getByText('Extra Emails')).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});

test('Church A staff (not admin): no allowance banner', async ({ page }) => {
  await signIn(page, 'A_STAFF');
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('allowance-warning')).toHaveCount(0);
  await expect(page.getByTestId('subscription-locked')).toHaveCount(0);
});
