/**
 * SMS on Sozuri canary (O4), 12 Dec 2026. Church A connects Vestry's Sozuri TEST project
 * (keys passed in as SOZURI_TEST_PROJECT / SOZURI_TEST_KEY, never printed). No SMS is sent:
 *   - wrong key -> 400 (checked with Sozuri); right key -> connected, delivery report URL;
 *   - the browser cannot read a key or write sms_settings; status RPC shows no secrets;
 *   - Church B admin -> 403 for connect and send; no sign-in -> 401;
 *   - sms-send with no valid Kenyan number -> 400; unsigned delivery report -> ignored.
 * Church A stays connected (sender name "Sozuri", promotional) for the manual live test.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const PROJECT = process.env.SOZURI_TEST_PROJECT ?? '';
const KEY = process.env.SOZURI_TEST_KEY ?? '';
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

type Res = { status: number; body: Record<string, unknown> };
async function api(page: Page, apikey: string, path: string, body: unknown, opts: { auth?: boolean; method?: string } = {}): Promise<Res> {
  return page.evaluate(async ({ apikey, path, body, opts }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const base = `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co`;
    const headers: Record<string, string> = { apikey, 'Content-Type': 'application/json' };
    if (opts.auth !== false) headers.Authorization = `Bearer ${v.access_token}`;
    const r = await fetch(base + path, { method: opts.method ?? 'POST', headers, body: opts.method === 'GET' ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }, { apikey, path, body, opts });
}

test('O4: Church A admin connects Sozuri; secrets stay on the server', async ({ page }) => {
  expect(PROJECT && KEY, 'SOZURI_TEST_PROJECT / SOZURI_TEST_KEY').toBeTruthy();
  const apikey = await signInWithKey(page, 'A_ADMIN');

  const wrong = await api(page, apikey, '/functions/v1/sms-connect', { action: 'connect', tenant_id: A, project: PROJECT, api_key: 'wrong-key-qa', sender_id: 'Sozuri', message_type: 'promotional' });
  expect(wrong.status).toBe(400);

  const ok = await api(page, apikey, '/functions/v1/sms-connect', { action: 'connect', tenant_id: A, project: PROJECT, api_key: KEY, sender_id: 'Sozuri', message_type: 'promotional' });
  expect(ok.status).toBe(200);
  expect(String(ok.body.delivery_report_url)).toContain(`/functions/v1/sozuri-delivery-webhook?church=${A}`);
  expect(JSON.stringify(ok.body)).not.toContain(KEY);

  const status = await api(page, apikey, '/rest/v1/rpc/sms_connection_status', { p_tenant_id: A });
  expect(status.status).toBe(200);
  expect(status.body).toMatchObject({ connected: true, project: PROJECT, sender_id: 'Sozuri', message_type: 'promotional' });
  expect(JSON.stringify(status.body)).not.toContain(KEY);

  // The browser can read the row but never a key, and cannot write it.
  const row = await api(page, apikey, `/rest/v1/sms_settings?tenant_id=eq.${A}&select=*`, null, { method: 'GET' });
  expect(JSON.stringify(row.body)).not.toContain(KEY);
  const write = await api(page, apikey, `/rest/v1/sms_settings?tenant_id=eq.${A}`, { sender_id: 'HACKED' }, { method: 'PATCH' });
  expect([401, 403]).toContain(write.status);
  expect(((await api(page, apikey, '/rest/v1/rpc/sms_credentials_for_tenant', { p_tenant_id: A })).status)).not.toBe(200);

  const noNumbers = await api(page, apikey, '/functions/v1/sms-send', { tenant_id: A, recipients: [{ phone: '+44 7700 900123' }], message: 'QA canary' });
  expect(noNumbers.status).toBe(400);

  // Sozuri calls the webhook server-to-server (no CORS), so call it from the test runner.
  const fnBase = await page.evaluate(() => { const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!; return `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co`; });
  const unsigned = await page.request.post(`${fnBase}/functions/v1/sozuri-delivery-webhook?church=${A}`, { data: { messageId: 'qa-canary-unsigned', status: 'success' } });
  expect(unsigned.status()).toBe(200);
  expect(await unsigned.json()).toMatchObject({ ok: false });

  for (const fn of ['sms-connect', 'sms-send']) expect((await api(page, apikey, `/functions/v1/${fn}`, { tenant_id: A }, { auth: false })).status, fn).toBe(401);
});

test('O4: Church B admin cannot connect or send SMS for Church A', async ({ page }) => {
  const apikey = await signInWithKey(page, 'B_ADMIN');
  expect((await api(page, apikey, '/functions/v1/sms-connect', { action: 'disconnect', tenant_id: A })).status).toBe(403);
  expect((await api(page, apikey, '/functions/v1/sms-send', { tenant_id: A, recipients: [{ phone: '0712345678' }], message: 'QA' })).status).toBe(403);
  expect((await api(page, apikey, '/rest/v1/rpc/sms_connection_status', { p_tenant_id: A })).status).not.toBe(200);
});
