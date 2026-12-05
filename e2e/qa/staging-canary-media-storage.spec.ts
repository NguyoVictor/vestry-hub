/**
 * Media storage rules canary (5 Dec, migration 20261205090000). Calls the Storage API
 * directly with real sessions (the way any browser could, skipping the app's screens).
 * Every file this test creates is removed again by Church A's admin at the end.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const SUPABASE = 'https://xwbajophstetbnnemsyq.supabase.co';
const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const FILE = `${A}/qa-canary-media-${Date.now()}.mp3`;
const DOC = `${A}/qa-canary-resource-${Date.now()}.pdf`;
// Each bucket only accepts certain file types; send an accepted one so a refusal can only come from the rules.
const TYPE: Record<string, string> = {
  'sermon-audio': 'audio/mpeg', 'church-audio': 'audio/mpeg', 'sermon-thumbnails': 'image/png', 'quiz-covers': 'image/png',
  'church-video': 'video/mp4', 'facility-videos': 'video/mp4', 'survey-uploads': 'application/pdf', resources: 'application/pdf',
};
const RLS = /row-level security/i;

test.use({ extraHTTPHeaders: {} });
test.describe.configure({ mode: 'serial' });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

type Res = { status: number; body: string };

/** One Storage API call from the page; signedIn=false sends only the public key. */
async function storage(page: Page, apikey: string, method: string, path: string, body?: string, signedIn = true): Promise<Res> {
  return page.evaluate(async ({ base, key, method, path, body, signedIn }) => {
    const raw = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    const token = signedIn && raw ? JSON.parse(localStorage.getItem(raw) ?? '{}').access_token : key;
    const headers: Record<string, string> = { apikey: key, Authorization: `Bearer ${token}` };
    let payload: BodyInit | undefined;
    if (body?.startsWith('FILE:')) { headers['Content-Type'] = body.slice(5); headers['x-upsert'] = 'false'; payload = new Blob([new Uint8Array(256)]); }
    else if (body) { headers['Content-Type'] = 'application/json'; payload = body; }
    const r = await fetch(`${base}/storage/v1/${path}`, { method, headers, body: payload });
    return { status: r.status, body: (await r.text()).slice(0, 300) };
  }, { base: SUPABASE, key: apikey, method, path, body, signedIn });
}

async function session(page: Page, actor: 'A_ADMIN' | 'B_ADMIN') {
  const req = page.waitForRequest((r) => r.url().startsWith(SUPABASE) && !!r.headers()['apikey']);
  await signIn(page, actor);
  return (await req).headers()['apikey'];
}

test('Church B admin cannot put files in Church A folders', async ({ page }) => {
  const key = await session(page, 'B_ADMIN');
  for (const bucket of ['sermon-audio', 'sermon-thumbnails', 'church-video', 'church-audio', 'facility-videos', 'quiz-covers']) {
    const r = await storage(page, key, 'POST', `object/${bucket}/${A}/qa-canary-b.bin`, `FILE:${TYPE[bucket]}`);
    expect(r.status, `${bucket}: ${r.body}`).toBeGreaterThanOrEqual(400);
    expect(r.body, bucket).toMatch(RLS);
  }
});

test('not signed in: no survey file outside an open survey, no sermon upload', async ({ page }) => {
  const key = await session(page, 'A_ADMIN');
  const loose = await storage(page, key, 'POST', 'object/survey-uploads/qa-canary-loose.pdf', `FILE:${TYPE['survey-uploads']}`, false);
  const sermon = await storage(page, key, 'POST', `object/sermon-audio/${A}/qa-canary-anon.mp3`, `FILE:${TYPE['sermon-audio']}`, false);
  expect([loose.status >= 400, sermon.status >= 400]).toEqual([true, true]);
  expect(loose.body).toMatch(RLS);
  expect(sermon.body).toMatch(RLS);
});

test('Church A admin uploads; Church B admin can neither read nor delete it', async ({ page, browser }) => {
  const keyA = await session(page, 'A_ADMIN');
  const up = await storage(page, keyA, 'POST', `object/sermon-audio/${FILE}`, `FILE:${TYPE['sermon-audio']}`);
  expect(up.status, up.body).toBe(200);
  const res = await storage(page, keyA, 'POST', `object/resources/${DOC}`, `FILE:${TYPE['resources']}`); // bucket created by the migration
  expect(res.status, res.body).toBe(200);

  const other = await browser.newPage();
  await scopeBypassToPreview(other);
  const keyB = await session(other, 'B_ADMIN');
  const read = await storage(other, keyB, 'POST', `object/sign/sermon-audio/${FILE}`, JSON.stringify({ expiresIn: 60 }));
  expect(read.status, read.body).toBeGreaterThanOrEqual(400);
  await storage(other, keyB, 'DELETE', 'object/sermon-audio', JSON.stringify({ prefixes: [FILE] }));
  await other.close();

  const stillThere = await storage(page, keyA, 'POST', `object/sign/sermon-audio/${FILE}`, JSON.stringify({ expiresIn: 60 }));
  expect(stillThere.status, stillThere.body).toBe(200);

  const del1 = await storage(page, keyA, 'DELETE', 'object/sermon-audio', JSON.stringify({ prefixes: [FILE] }));
  const del2 = await storage(page, keyA, 'DELETE', 'object/resources', JSON.stringify({ prefixes: [DOC] }));
  expect(del1.body).toContain('qa-canary-media');
  expect(del2.body).toContain('qa-canary-resource');
});
