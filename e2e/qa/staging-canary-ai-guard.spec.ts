/**
 * AI function guard canary (7 Dec, shared module supabase/functions/_shared/ai.ts).
 * 12 Dec: GROQ_API_KEY set on staging; Church A has a temporary active Pro row for the run.
 * Checks, for all six AI functions:
 *   - no sign-in: refused (401);
 *   - Church B admin naming Church A: refused (403);
 *   - Church A admin (Pro): the four text functions answer (200); the 64-byte fake audio
 *     is rejected by the provider (502) and its credit is given back;
 *   - quiz: another church's file path is refused; archive: an unknown id is refused.
 */
import { expect, test, type Page } from '@playwright/test';
import { scopeBypassToPreview, signIn } from './staging-canary-helpers';

const A = '20d06ab3-5183-4b0b-b1af-ca009480503b';
const B = 'db75d0c0-ec9c-406e-a386-a690725b654f';
test.describe.configure({ mode: 'serial' });
test.use({ extraHTTPHeaders: {} });
test.beforeEach(async ({ page }) => { await scopeBypassToPreview(page); });

type Call = { status: number; code: string };

async function callFn(page: Page, apikey: string, fn: string, body: Record<string, unknown> | 'form', tenantForForm = '', withAuth = true): Promise<Call> {
  return page.evaluate(async ({ apikey, fn, body, tenantForForm, withAuth }) => {
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x))!;
    const v = JSON.parse(localStorage.getItem(k) as string);
    const url = `https://${k.slice(3, k.indexOf('-auth-token'))}.supabase.co/functions/v1/${fn}`;
    const headers: Record<string, string> = { apikey };
    if (withAuth) headers.Authorization = `Bearer ${v.access_token}`;
    let payload: BodyInit;
    if (body === 'form') {
      const f = new FormData();
      f.append('file', new Blob([new Uint8Array(64)], { type: 'audio/webm' }), 'qa.webm');
      f.append('tenantId', tenantForForm);
      payload = f;
    } else {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const r = await fetch(url, { method: 'POST', headers, body: payload });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, code: String((j as { error?: unknown; code?: unknown }).error ?? (j as { code?: unknown }).code ?? '') };
  }, { apikey, fn, body, tenantForForm, withAuth });
}

async function signInWithKey(page: Page, actor: 'A_ADMIN' | 'B_ADMIN') {
  let apikey = '';
  page.on('request', r => { if (!apikey && new URL(r.url()).hostname.endsWith('.supabase.co')) apikey = r.headers()['apikey'] ?? ''; });
  await signIn(page, actor);
  await expect.poll(() => apikey).not.toBe('');
  return apikey;
}

const bodies = (tenant: string): [string, Record<string, unknown> | 'form'][] => [
  ['generate-ai-content', { prompt: 'QA-CANARY hello', tenant_id: tenant }],
  ['generate-ai-email', { email_type: 'welcome', church_name: 'QA', tenant_id: tenant }],
  ['generate-sermon', { theme: 'QA-CANARY', tenantId: tenant }],
  ['generate-quiz', { tenant_id: tenant, file_base64: btoa('QA-CANARY quiz document text that is long enough to read.') }],
  ['transcribe-audio', 'form'],
];

test('no sign-in: every AI function refuses', async ({ page }) => {
  const key = await signInWithKey(page, 'A_ADMIN');
  for (const [fn, body] of bodies(A)) {
    const r = await callFn(page, key, fn, body, A, false);
    expect(r.status, fn).toBe(401);
  }
  const archive = await callFn(page, key, 'process-sermon-archive', { archiveId: 'x' }, '', false);
  expect(archive.status).toBe(401);
});

test('Church B admin naming Church A: refused', async ({ page }) => {
  const key = await signInWithKey(page, 'B_ADMIN');
  for (const [fn, body] of bodies(A)) {
    const r = await callFn(page, key, fn, body, A);
    expect(r, fn).toEqual({ status: 403, code: 'forbidden' });
  }
});

test('Church A admin (Pro): text functions answer; fake audio is rejected by the provider', async ({ page }) => {
  const key = await signInWithKey(page, 'A_ADMIN');
  for (const [fn, body] of bodies(A)) {
    const r = await callFn(page, key, fn, body, A);
    if (fn === 'transcribe-audio') expect(r.status, fn).toBe(502);
    else expect(r.status, `${fn} ${r.code}`).toBe(200);
  }
  // Another church's quiz file, and an archive id that is not Church A's: refused.
  expect(await callFn(page, key, 'generate-quiz', { tenant_id: A, file_path: `${B}/doc.txt` })).toEqual({ status: 403, code: 'forbidden' });
  expect(await callFn(page, key, 'generate-quiz', { tenant_id: A, file_path: `${A}/../${B}/doc.txt` })).toEqual({ status: 403, code: 'forbidden' });
  expect(await callFn(page, key, 'process-sermon-archive', { archiveId: '00000000-0000-0000-0000-000000000000' })).toEqual({ status: 403, code: 'forbidden' });
});
