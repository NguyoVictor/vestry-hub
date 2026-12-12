/**
 * App email canary (O2), 12 Dec 2026. RESEND_API_KEY and VESTRY_TEAM_EMAIL set on staging;
 * the queue cron calls this project (20261212120000). Church A has a temporary Pro row.
 *   - Church A admin queues one email to Resend's test inbox (delivered@resend.dev) -> 202;
 *     the cron worker delivers it (checked in the database after the run);
 *   - attachments from outside the church's own uploads -> 400;
 *   - Church B admin sending as Church A -> 403; no sign-in -> 401;
 *   - team notifications: no sign-in -> 401, other church -> 403, bad input -> 400/404
 *     (no team email is sent by this canary).
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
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

async function call(page: Page, apikey: string, fn: string, body: Record<string, unknown>, withAuth = true) {
  return page.evaluate(async ({ apikey, fn, body, withAuth }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const url = `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co/functions/v1/${fn}`;
    const headers: Record<string, string> = { apikey, 'Content-Type': 'application/json' };
    if (withAuth) headers.Authorization = `Bearer ${v.access_token}`;
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})) as Record<string, unknown>;
    return { status: r.status, error: String(j.error ?? ''), job_id: typeof j.job_id === 'string' ? j.job_id : null };
  }, { apikey, fn, body, withAuth });
}

const mail = { tenant_id: A, channel: 'email', subject: 'QA-CANARY app email {{first_name}}', body: 'Hello {{first_name}},\nQA canary <b>escaped</b>.' };

test('O2: Church A admin queues an email; bad attachments refused; team notifications guarded', async ({ page }) => {
  const apikey = await signInWithKey(page, 'A_ADMIN');
  const sent = await call(page, apikey, 'send-communication', { ...mail, recipients: [{ email: 'delivered@resend.dev', first_name: 'Canary', name: 'Canary' }] });
  expect(sent.status).toBe(202);
  expect(sent.job_id).toMatch(/^[0-9a-f-]{36}$/);
  console.log(`queued job ${sent.job_id}`);

  const badFile = await call(page, apikey, 'send-communication', { ...mail, recipients: [{ email: 'delivered@resend.dev' }], attachments: [{ name: 'x.pdf', url: 'https://example.com/x.pdf' }] });
  expect(badFile.status).toBe(400);

  expect((await call(page, apikey, 'legal-signature-notify', { tenantId: A, agreementKey: 'qa-canary-no-such-agreement' })).status).toBe(404);
  expect((await call(page, apikey, 'website-consultation', { tenantId: A, contactName: 'QA', email: 'not-an-email' })).status).toBe(400);
  for (const fn of ['send-communication', 'legal-signature-notify', 'data-download-request', 'website-consultation']) {
    expect((await call(page, apikey, fn, { tenant_id: A, tenantId: A }, false)).status, fn).toBe(401);
  }
});

test('O2: Church B admin cannot send or notify as Church A', async ({ page }) => {
  const apikey = await signInWithKey(page, 'B_ADMIN');
  expect((await call(page, apikey, 'send-communication', { ...mail, recipients: [{ email: 'delivered@resend.dev' }] })).status).toBe(403);
  for (const fn of ['legal-signature-notify', 'data-download-request', 'website-consultation']) {
    expect((await call(page, apikey, fn, { tenantId: A, agreementKey: 'x', contactName: 'QA', email: 'qa@example.com' })).status, fn).toBe(403);
  }
});
