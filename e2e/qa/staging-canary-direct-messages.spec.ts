/**
 * O2 direct-message functions canary (28 Nov). Calls the deployed staging
 * functions with real sessions. No email or SMS provider is configured on
 * staging, so nothing is sent: this checks who may call them and which church's
 * records they may touch. Metering is covered by the rolled-back DB test.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const SUPABASE = 'https://xwbajophstetbnnemsyq.supabase.co';
const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const A_MEMBER = '4cb0c021-06c8-4b0c-ba52-ff2128a24344';
const B_MEMBER = '00e12e61-7574-44f4-8aa1-df79c52ee468';

test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

/** Calls a function from the page; with signedIn=false only the public key is sent. */
async function call(page: Page, apikey: string, fn: string, body: unknown, signedIn = true) {
  return page.evaluate(async ({ base, key, fn, body, signedIn }) => {
    const raw = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
    const token = signedIn && raw ? JSON.parse(localStorage.getItem(raw) ?? '{}').access_token : key;
    const r = await fetch(`${base}/functions/v1/${fn}`, { method: 'POST', headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  }, { base: SUPABASE, key: apikey, fn, body, signedIn });
}

async function session(page: Page, actor: 'A_ADMIN' | 'B_ADMIN') {
  const req = page.waitForRequest((r) => r.url().startsWith(SUPABASE) && !!r.headers()['apikey']);
  await signIn(page, actor);
  return (await req).headers()['apikey'];
}

test('not signed in: all three refuse (no open relay)', async ({ page }) => {
  const key = await session(page, 'A_ADMIN');
  const booking = await call(page, key, 'send-booking-confirmation', { channel: 'email', to: 'someone@example.com', body: 'x', booking_id: 'x', tenant_id: A }, false);
  const welcome = await call(page, key, 'send-member-welcome', { memberId: A_MEMBER, tenantId: A, channel: 'email' }, false);
  const bible = await call(page, key, 'send-bible-reminder', { action: 'send_reminder', toEmail: 'someone@example.com' }, false);
  expect([booking.status, welcome.status, bible.status]).toEqual([401, 401, 401]);
  expect(JSON.stringify(welcome.body)).not.toContain('@');
});

test('Church B admin cannot use Church A', async ({ page }) => {
  const key = await session(page, 'B_ADMIN');
  const welcome = await call(page, key, 'send-member-welcome', { memberId: A_MEMBER, tenantId: A, channel: 'email' });
  const booking = await call(page, key, 'send-booking-confirmation', { channel: 'email', body: 'x', booking_id: 'x', tenant_id: A });
  expect([welcome.status, booking.status]).toEqual([403, 403]);
});

test('Church A admin: only Church A records; free text emailing removed', async ({ page }) => {
  const key = await session(page, 'A_ADMIN');
  const otherChurchMember = await call(page, key, 'send-member-welcome', { memberId: B_MEMBER, tenantId: A, channel: 'email' });
  expect(otherChurchMember.status).toBe(404);
  const own = await call(page, key, 'send-member-welcome', { memberId: A_MEMBER, tenantId: A, channel: 'email' });
  expect(own.status).toBe(200); // no email provider on staging: details for sharing by hand
  expect(own.body.no_provider).toBe(true);
  const fakeBooking = await call(page, key, 'send-booking-confirmation', { channel: 'email', body: 'x', booking_id: 'does-not-exist', tenant_id: A });
  expect(fakeBooking.status).toBe(404);
  const relay = await call(page, key, 'send-bible-reminder', { action: 'send_reminder', toEmail: 'someone@example.com' });
  expect(relay.status).toBe(410);
  const pref = await call(page, key, 'send-bible-reminder', { action: 'save_preference' });
  expect(pref.status).toBe(200);
});
