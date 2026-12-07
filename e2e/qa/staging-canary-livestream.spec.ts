/**
 * Livestream canary (Finding 16, 7 Dec): Church A admin on a Preview built with
 * VITE_FEATURE_LIVESTREAM=true. Adds a provider, schedules a published stream,
 * goes live, posts and hides a team chat message, ends the stream, adds the
 * recording, then removes everything. QA-CANARY tagged; checked after reloads.
 * Member-side steps (watching, chat, prayer) are covered by the rolled-back DB
 * test because they need an emailed member sign-in code.
 */
import { expect, test, type Page } from '@playwright/test';
import { CANARY_TAG, scopeBypassToPreview, signIn, watch } from './staging-canary-helpers';

test.describe.configure({ mode: 'serial' });
// The Preview bypass header goes to the Preview only (YouTube and Google Fonts refuse it).
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });
// The page polls, so the network rarely goes idle: wait for the page heading instead.
const settle = async (p: Page) => { await p.waitForLoadState('domcontentloaded'); await p.getByRole('heading', { level: 1 }).last().waitFor().catch(() => {}); };
const toast = (p: Page, text: string | RegExp) => p.locator('[data-sonner-toast]').filter({ hasText: text }).first();
const VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

// Removes QA-CANARY streams/providers left by an interrupted earlier run (through the UI).
async function removeLeftovers(page: Page) {
  await expect(page.getByRole('heading', { name: 'Upcoming', exact: true })).toBeVisible();
  for (;;) {
    const del = page.getByTestId('stream-row').filter({ hasText: 'QA-CANARY' }).getByRole('button', { name: /^Delete QA-CANARY/ }).first();
    if (!(await del.count())) break;
    await del.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete stream' }).click();
    await expect(toast(page, 'Stream deleted')).toBeVisible();
    await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached' }).catch(() => {});
  }
  await page.getByRole('tab', { name: 'Providers' }).click();
  await expect(page.getByTestId('livestream-providers').getByText(/Streaming providers/)).toBeVisible();
  await page.getByTestId('livestream-providers').locator('.animate-pulse').waitFor({ state: 'detached' }).catch(() => {});
  for (;;) {
    const rm = page.getByRole('button', { name: /^Remove QA-CANARY/ }).first();
    if (!(await rm.count())) break;
    await rm.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove provider' }).click();
    await expect(toast(page, 'Provider removed')).toBeVisible();
    await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached' }).catch(() => {});
  }
  await page.getByRole('tab', { name: 'Streams' }).click();
}

test('F16: provider, schedule, go live, chat moderation, end, recording, clean up', async ({ page }) => {
  test.setTimeout(300_000);
  const w = watch(page);
  const provider = `${CANARY_TAG} channel`;
  const title = `${CANARY_TAG} stream`;
  await signIn(page, 'A_ADMIN');
  await page.goto('/livestreaming');
  await settle(page);
  await expect(page.getByRole('heading', { name: 'Livestreaming', exact: true })).toBeVisible();
  await expect(page.getByText('next iteration')).toHaveCount(0);
  await removeLeftovers(page);

  // Provider
  await page.getByRole('tab', { name: 'Providers' }).click();
  await page.getByRole('button', { name: 'Add provider' }).click();
  let dlg = page.getByRole('dialog');
  await dlg.getByLabel('Name').fill(provider);
  await dlg.getByLabel('Stream or channel link').fill('http://example.com/x');
  await expect(dlg.getByText('The link must start with https://')).toBeVisible();
  await dlg.getByLabel('Stream or channel link').fill(VIDEO);
  await dlg.getByRole('button', { name: 'Test link' }).click();
  await expect(dlg.locator('iframe[src*="youtube.com/embed/aqz-KE-bpKQ"]')).toBeVisible();
  await dlg.getByRole('button', { name: 'Save provider' }).click();
  await expect(toast(page, 'Provider saved')).toBeVisible();
  const provRow = page.getByTestId('provider-row').filter({ hasText: provider });
  await expect(provRow).toBeVisible();
  const star = provRow.getByRole('button', { name: `Make ${provider} the default` });
  if (await star.count()) { await star.click(); await expect(toast(page, 'Default provider set')).toBeVisible(); }

  // Schedule (uses the default provider)
  await page.getByRole('tab', { name: 'Streams' }).click();
  await page.getByRole('button', { name: 'Schedule stream' }).first().click();
  dlg = page.getByRole('dialog');
  await dlg.getByLabel('Stream title').fill(title);
  await expect(dlg.getByLabel('Stream link')).toHaveValue(VIDEO);
  await dlg.getByRole('button', { name: 'Schedule stream' }).click();
  await expect(toast(page, 'Stream scheduled')).toBeVisible();
  await page.reload(); await settle(page);
  const row = page.getByTestId('stream-row').filter({ hasText: title });
  await expect(row).toContainText('Upcoming');

  // Go live; stats follow
  const liveBefore = Number(await page.getByTestId('stat-live').innerText());
  await row.getByRole('button', { name: 'Go live' }).click();
  await expect(toast(page, 'You are live')).toBeVisible();
  await expect(row).toContainText('Live');
  await expect(page.getByTestId('stat-live')).toHaveText(String(liveBefore + 1));
  await expect(row).toContainText('watching in the portal');

  // Chat: team message, hide, show
  await row.getByRole('button', { name: 'Chat' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Message as the church team').fill(`${CANARY_TAG} welcome`);
  await sheet.getByRole('button', { name: 'Send' }).click();
  const msg = sheet.getByTestId('admin-chat-message').filter({ hasText: `${CANARY_TAG} welcome` });
  await expect(msg).toBeVisible();
  await expect(msg).toContainText('Team');
  await msg.getByRole('button', { name: 'Hide' }).click();
  await expect(toast(page, 'Message hidden from members')).toBeVisible();
  await expect(msg.getByRole('button', { name: 'Show' })).toBeVisible();
  await page.keyboard.press('Escape');

  // End, then recording
  await row.getByRole('button', { name: 'End stream' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'End stream' }).click();
  await expect(toast(page, 'Stream ended')).toBeVisible();
  await page.reload(); await settle(page);
  const past = page.getByTestId('stream-row').filter({ hasText: title });
  await expect(past).toContainText('Completed');
  await past.getByRole('button', { name: /recording/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save recording' }).click();
  await expect(toast(page, 'Recording saved')).toBeVisible();
  await expect(past.getByRole('button', { name: 'Recording' })).toBeVisible();

  // Prayer requests tab renders from the database
  await page.getByRole('tab', { name: /Prayer requests/ }).click();
  await expect(page.getByRole('link', { name: 'Open Requests' })).toBeVisible();

  // Clean up
  await page.getByRole('tab', { name: 'Streams' }).click();
  await past.getByRole('button', { name: `Delete ${title}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete stream' }).click();
  await expect(toast(page, 'Stream deleted')).toBeVisible();
  await page.getByRole('tab', { name: 'Providers' }).click();
  await provRow.getByRole('button', { name: `Remove ${provider}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove provider' }).click();
  await expect(toast(page, 'Provider removed')).toBeVisible();
  await page.reload(); await settle(page);
  await expect(page.getByTestId('stream-row').filter({ hasText: title })).toHaveCount(0);

  console.log('livestream failures:', JSON.stringify(w.failures));
  expect(w.pageErrors).toEqual([]);
});

test('F16: settings page shows the same providers list', async ({ page }) => {
  const w = watch(page);
  await signIn(page, 'A_ADMIN');
  await page.goto('/settings/livestreaming');
  await settle(page);
  await expect(page.getByTestId('livestream-providers')).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});
