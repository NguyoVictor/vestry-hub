/**
 * Billing + public sermon previews canary (28 Nov). Setup (SQL, staging only):
 * QA Church B is set to pending_payment; one QA-CANARY published sermon exists
 * in Church A. Both are removed after the run. No payment is sent: the pay
 * dialog is opened and its total checked, nothing more.
 */
import { expect, test } from '@playwright/test';
import { scopeBypassToPreview, signIn, watch } from './staging-canary-helpers';

const A = process.env.PW_TENANT_A_ID ?? '';
test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

test('Church A (existing church): not locked; Billing shows legacy + the three quotation plans', async ({ page }) => {
  const w = watch(page);
  await signIn(page, 'A_ADMIN');
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('subscription-locked')).toHaveCount(0);
  await page.goto('/settings/billing');
  await expect(page.getByTestId('billing-status')).toHaveAttribute('data-access', 'legacy', { timeout: 30_000 });
  await expect(page.getByTestId('plan-card-normal')).toContainText('KSh 10,500');
  await expect(page.getByTestId('plan-card-growth')).toContainText('KSh 13,000');
  await expect(page.getByTestId('plan-card-pro')).toContainText('KSh 16,500');
  await expect(page.getByText(/Free/)).toHaveCount(0);
  expect(w.pageErrors).toEqual([]);
});

test('Church B (awaiting payment): admin is sent to Billing; first payment = plan + setup fee', async ({ page }) => {
  const w = watch(page);
  await signIn(page, 'B_ADMIN');
  await page.goto('/members');
  await expect(page.getByTestId('subscription-locked')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'Choose a plan' }).click();
  await expect(page).toHaveURL(/\/settings\/billing/);
  await expect(page.getByTestId('billing-status')).toHaveAttribute('data-access', 'pending_payment', { timeout: 30_000 });
  await page.getByTestId('plan-card-normal').getByRole('button', { name: /Activate with Normal/ }).click();
  const dialog = page.getByTestId('pay-dialog');
  await expect(dialog).toContainText('Onboarding and setup fee');
  await expect(dialog.getByTestId('pay-total')).toHaveText('KSh 20,500');
  expect(w.pageErrors).toEqual([]);
});

test('Church B staff (not admin): told to ask the administrator', async ({ page }) => {
  await signIn(page, 'B_STAFF');
  await page.goto('/dashboard');
  await expect(page.getByTestId('subscription-locked')).toContainText(/ask your church administrator/, { timeout: 30_000 });
});

test('Public sermons: anonymous visitor sees the topic and only the first 10 sentences', async ({ page }) => {
  test.skip(!A, 'PW_TENANT_A_ID not set');
  await page.goto(`/sermons/${A}`);
  const card = page.getByText('QA-CANARY Walking in Grace');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  const excerpt = page.getByTestId('sermon-excerpt');
  await expect(excerpt).toContainText('Sentence ten.');
  await expect(page.getByText(/Sentence eleven|FULL MANUSCRIPT/)).toHaveCount(0);
});
