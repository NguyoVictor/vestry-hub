/**
 * Media pages canary (5 Dec): Findings 15 (sermon save), 13 (Church Media upload +
 * albums) and 12 (Song Library details + set lists) on a Preview built with
 * VITE_FEATURE_MEDIA=true. Church A admin; everything is QA-CANARY tagged and removed
 * at the end of each test. Persistence is checked after a page reload.
 */
import { expect, test, type Page } from '@playwright/test';
import { CANARY_TAG, signIn, watch } from './staging-canary-helpers';

test.describe.configure({ mode: 'serial' });
const settle = (p: Page) => p.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
const toast = (p: Page, text: string | RegExp) => p.locator('[data-sonner-toast]').filter({ hasText: text }).first();

// Smallest valid PNG (1x1), generated here so no file is stored in the repo.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('F15: admin saves a sermon with a description; it persists; then deletes it', async ({ page }) => {
  const w = watch(page);
  const title = `${CANARY_TAG} sermon`;
  await signIn(page, 'A_ADMIN');
  await page.goto('/sermons');
  await settle(page);
  await page.getByRole('button', { name: 'Add Sermon' }).click();
  await page.getByPlaceholder('Enter sermon title').fill(title);
  await page.getByPlaceholder('Brief summary of the sermon').fill('QA description');
  await page.getByRole('button', { name: 'Save Sermon' }).click();
  await expect(toast(page, 'Sermon saved')).toBeVisible();
  await page.reload(); await settle(page);
  const row = page.locator('tr').filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /Delete/ }).click();
  await expect(toast(page, 'Sermon deleted')).toBeVisible();
  console.log('sermon failures:', JSON.stringify(w.failures));
  expect(w.pageErrors).toEqual([]);
});

test('F13: admin uploads an image, creates an album, adds the image; persists; then cleans up', async ({ page }) => {
  const w = watch(page);
  const album = `${CANARY_TAG} album`;
  const imgTitle = `${CANARY_TAG} image`;
  await signIn(page, 'A_ADMIN');
  await page.goto('/church-media');
  await settle(page);
  await page.getByRole('button', { name: 'Upload Images' }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.locator('input[type="file"]').setInputFiles({ name: 'qa-canary.png', mimeType: 'image/png', buffer: PNG });
  await dlg.getByPlaceholder('Enter image title').fill(imgTitle);
  await dlg.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(toast(page, 'Uploaded successfully')).toBeVisible();

  await page.getByRole('button', { name: /Albums/ }).click();
  await page.getByRole('button', { name: 'Create Album' }).first().click();
  await page.getByLabel('Album name').fill(album);
  await page.getByRole('dialog').getByRole('button', { name: 'Create album' }).click();
  await expect(toast(page, 'Album created')).toBeVisible();
  await page.getByTestId('album-card').filter({ hasText: album }).click();
  await page.getByRole('button', { name: 'Add images' }).click();
  await page.getByRole('button', { name: `Select ${imgTitle}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Add 1 image/ }).click();
  await expect(toast(page, /added to/)).toBeVisible();
  await expect(page.getByTestId('album-image')).toHaveCount(1);

  await page.reload(); await settle(page);
  await page.getByRole('button', { name: /Albums/ }).click();
  await expect(page.getByTestId('album-card').filter({ hasText: album })).toContainText('1 image');

  // Clean up: delete the album (image stays), then delete the image.
  await page.getByTestId('album-card').filter({ hasText: album }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete album' }).click();
  await expect(toast(page, 'Album deleted')).toBeVisible();
  await page.getByRole('button', { name: /Images/ }).click();
  const card = page.locator('div.group').filter({ hasText: imgTitle }).first();
  await card.hover();
  await card.getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(toast(page, 'Deleted successfully')).toBeVisible();
  console.log('media failures:', JSON.stringify(w.failures));
  expect(w.pageErrors).toEqual([]);
});

test('F12: songs open in a detail view; a set list keeps its songs in the saved order', async ({ page }) => {
  const w = watch(page);
  const s1 = `${CANARY_TAG} Song A`;
  const s2 = `${CANARY_TAG} Song B`;
  const list = `${CANARY_TAG} set list`;
  await signIn(page, 'A_ADMIN');
  await page.goto('/song-library');
  await settle(page);
  for (const [title, lyrics] of [[s1, 'Line one of A'], [s2, 'Line one of B']]) {
    await page.getByRole('button', { name: 'Add Song' }).click();
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Key').fill('G');
    await page.getByLabel('Lyrics').fill(lyrics);
    await page.getByRole('dialog').getByRole('button', { name: 'Add song' }).click();
    await expect(toast(page, 'Song added')).toBeVisible();
  }
  await page.getByTestId('song-card').filter({ hasText: s1 }).click();
  await expect(page.getByTestId('song-detail')).toContainText('Line one of A');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'List view' }).click();
  await page.getByTestId('song-row').filter({ hasText: s2 }).click();
  await expect(page.getByTestId('song-detail')).toContainText('Line one of B');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Setlists' }).click();
  await page.getByRole('button', { name: 'New Setlist' }).click();
  await page.getByLabel('Name').fill(list);
  await page.getByRole('dialog').getByRole('button', { name: 'Create set list' }).click();
  await expect(toast(page, 'Set list created')).toBeVisible();
  await expect(page.getByTestId('setlist-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Add songs' }).click();
  await page.getByLabel('Search the library').fill(CANARY_TAG);
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(s1) }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(s2) }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: `Move ${s2} up` }).click();
  await page.getByRole('button', { name: 'Save order' }).click();
  await expect(toast(page, 'Set list saved')).toBeVisible();

  await page.reload(); await settle(page);
  await page.getByRole('tab', { name: 'Setlists' }).click();
  await page.getByTestId('setlist-card').filter({ hasText: list }).click();
  await expect(page.getByTestId('setlist-item')).toHaveCount(2);
  await expect(page.getByTestId('setlist-item').nth(0)).toContainText(s2);
  await expect(page.getByTestId('setlist-item').nth(1)).toContainText(s1);

  // Clean up.
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete set list' }).click();
  await expect(toast(page, 'Set list deleted')).toBeVisible();
  await page.getByRole('tab', { name: 'Songs' }).click();
  await page.getByRole('button', { name: 'List view' }).click();
  for (const title of [s1, s2]) {
    await page.getByTestId('song-row').filter({ hasText: title }).click();
    await page.getByTestId('song-detail').getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete song' }).click();
    await expect(toast(page, 'Song deleted')).toBeVisible();
  }
  console.log('song failures:', JSON.stringify(w.failures));
  expect(w.pageErrors).toEqual([]);
});
