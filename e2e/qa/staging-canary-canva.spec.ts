/**
 * Graphics Studio / Canva sign-in canary, 12 Dec 2026 (CANVA_REDIRECT_ORIGINS=http://localhost:8080 on staging).
 *   - Church A admin starting sign-in for an allowed origin -> Canva authorize URL with PKCE S256 and a
 *     random state that does not contain the church id; a Preview origin not yet allowed -> 400;
 *   - a made-up state is refused by canva-callback; no sign-in -> 401.
 * The full round trip needs the redirect address registered on the Canva app (K2) and a person to log in.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

async function call(page: Page, apikey: string, fn: string, body: unknown, auth = true) {
  return page.evaluate(async ({ apikey, fn, body, auth }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const headers: Record<string, string> = { apikey, 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = `Bearer ${v.access_token}`;
    const r = await fetch(`https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co/functions/v1/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { apikey, fn, body, auth });
}

test('Canva sign-in starts safely and refuses forged states', async ({ page }) => {
  let apikey = '';
  page.on('request', r => { if (!apikey && new URL(r.url()).hostname.endsWith('.supabase.co')) apikey = r.headers()['apikey'] ?? ''; });
  await signIn(page, 'A_ADMIN');
  await expect.poll(() => apikey).not.toBe('');

  const ok = await call(page, apikey, 'canva-oauth', { redirect_origin: 'http://localhost:8080' });
  expect(ok.status).toBe(200);
  const url = new URL(String(ok.body.authUrl));
  expect(url.origin).toBe('https://www.canva.com');
  expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8080/auth/canva/callback');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  const state = url.searchParams.get('state') ?? '';
  expect(state.length).toBeGreaterThanOrEqual(40);
  expect(Buffer.from(state, 'base64').toString('latin1')).not.toContain(A);

  expect((await call(page, apikey, 'canva-oauth', { redirect_origin: 'https://evil.example.com' })).status).toBe(400);
  expect((await call(page, apikey, 'canva-callback', { code: 'x', state: 'forged-state-value' })).body).toMatchObject({ error: 'invalid_state' });
  expect((await call(page, apikey, 'canva-callback', { code: 'x', state: state })).status).toBe(502); // real state, fake code: Canva refuses
  expect((await call(page, apikey, 'canva-callback', { code: 'x', state: state })).body).toMatchObject({ error: 'invalid_state' }); // used once
  expect((await call(page, apikey, 'canva-oauth', {}, false)).status).toBe(401);

  // Canva itself accepts our client id and redirect for the sign-in page (no login is done here).
  const res = await page.request.get(url.toString(), { maxRedirects: 0 });
  console.log(`canva authorize -> ${res.status()} ${res.headers()['location']?.slice(0, 60) ?? ''}`);
});
