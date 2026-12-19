# Vestry Hub — Production readiness tracker (Gate A + Gate B)

Living list of everything that must be true before code reaches the live
domains. Updated at every phase close. Nothing here is done without evidence
in `RECOVERY_STATUS.md`. **No item below authorises touching Production or
Vercel Production settings; each needs the user's explicit go-ahead.**

Legend: ⬜ open · 🔶 in progress · ✅ done (with evidence) · 🔒 needs user decision/approval

_Last updated: 2026-12-07 (livestreaming rebuilt, older contract checks fixed, old test images removed, AI assistant groundwork; §25 L1, Q1, S1, A2)._

## A. Release mapping & environments (blocks Gate A)
| # | Item | Status | Notes |
|---|---|---|---|
| A1 | **R-1:** split Vercel `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` per environment (Production ≠ staging) | 🔧 plan ready — `docs/recovery/GATE_AB_RUNBOOK.md` §2 (approval at Gate A) | Live `main` hard-codes churchapp `crjdsxxkspvdwknrmijs`; shared Vercel var = staging. Merging unchanged would repoint live domains to staging. |
| A2 | Confirm which Supabase project is the real Production (churchapp vs another) and record its ref | 🔒 user | Read-only inspection of the live bundle showed churchapp. |
| A3 | Remove hard-coded churchapp URLs (`MemberWelcome.tsx:55`, `CommunicationsSettings.tsx:282`, `test-payhero-stk/index.ts:30`) | ✅ fixed locally (Phase 3 commit) | CI guard `check-no-hardcoded-supabase-projects.mjs` |
| A4 | `supabase/config.toml` `project_id` label still churchapp | ✅ now staging label (Phase 3 commit) | Local label only; linked ref is staging. |
| A5 | `STAFF_INVITATION_REDIRECT_ORIGIN` + Auth redirect allowlist set for the **Production** domain (`/auth/invite`, `/auth/reset-password`) | ⬜ Gate B | Staging uses a Preview origin; `stagingInviteOrigin()` deliberately rejects non-`*.vercel.app` origins → needs a reviewed production variant. |
| A6 | Vercel Production auto-deploy behaviour on merge to `main` reviewed | ⬜ Gate A | |
| A7 | **LIVE ISSUE (pre-existing):** `main` builds the payment callback URL from `VITE_SUPABASE_URL` = staging → churches that copied it into Daraja/PayHero send live callbacks to staging (function not deployed there → lost) | 🔒 user: check which live churches configured payments | Fixed by recovery branch + env split; see GATE_AB_RUNBOOK F-A2. |
| A8 | Merge to `main` auto-deploys Production; DB and frontend are not backward-compatible → coordinated window (deploy with --skip-domain, migrate, promote) | 🔧 runbook §3 | |

## B. Database & data (blocks Gate B)
| # | Item | Status | Notes |
|---|---|---|---|
| B1 | **Production backup** (DB + Storage) taken and restore-tested | ✅ DB 19 Dec 2026 (read-only dump: roles/schema/data, restored locally with matching counts) | `/Users/kushman/thinkpad/Vestry/backups/churchapp-2026-12-19/` (outside Git). Storage files (28, ~1 MB) not included; untouched by the switch. |
| B2 | Rehearse the Production change on a copy of Production | ✅ 19 Dec 2026 — **switch** rehearsed, not the 62 migrations | Production's contents disagree with its migration history (52 tables, 22 functions, 283 columns missing vs staging), so the 62 migrations fail. User decided: start Production clean with staging's exact structure. Plan + results: `docs/recovery/GATE_B_SWITCH_PLAN.md`. |
| B3 | **Backfill member portal links** for pre-existing members (staging: 16 of 19 had none) | 🔧 tool ready: `member-portal-backfill` (dry-run default; church admin = own church; deployed + dry-run tested on staging: 1 linked / 2 candidates). Run in Gate B window after approval | Reviewed one-off or admin Retry per member; without it existing members can't sign in. |
| B4 | Migration-history parity Production vs repo | ✅ checked 19 Dec 2026 | 298/360 recorded, none unknown; history is set to all 360 by switch step 4. |
| B5 | Rollback snapshots for every trigger patch captured from Production before applying | ⬜ Gate B | Staging snapshots in `docs/recovery/rollback/`. |
| B6 | Explain/clean the 20 Nov 04:55 UTC self-signup tenant on staging (not a canary) | ✅ closed | 14 Dec 2026: the user confirmed a team member created "One's Church" (d35fd549…); kept. |
| B7 | Orphan `service_request_types` rows (7 on staging) for a deleted tenant; table has no FK to `tenants` | ⬜ cleanup | Decide FK + cleanup; check Production. |
| B8 | **RLS-enabled tables with zero policies** (44 on staging; policies removed outside migrations). Run the same inventory on Production BEFORE applying `20261120140000`; Production may still have the old broad policies → review/replace rather than add alongside | 🔧 `docs/recovery/gate-b/preflight_production_readonly.sql` reports it (validated on staging) | Query in RECOVERY_STATUS §5. |

## C. Auth & email
| # | Item | Status | Notes |
|---|---|---|---|
| C1 | **Custom SMTP** on Production (and staging) | ⬜ 🔒 provider credentials | Built-in Supabase email rate limit blocked OTPs twice on 20 Nov. |
| C2 | Magic Link email template contains `{{ .Token }}` on Production | ⬜ Gate B | Staging verified working (8-digit code). |
| C3 | Production OTP length known; UI accepts 6–10 | ✅ | D-2 fix `401b055`. |
| C4 | JWT signing keys: staging = ES256; verify Production setting and `verify_jwt` behaviour | ⬜ Gate B | |
| C5 | "Resend staff invitation" path (expired invite → today only password reset) | ⬜ Phase 5 | |
| C6 | Leaked-password protection & Auth advisor items | 🔒 user: Auth → Attack Protection → "Prevent use of leaked passwords" ON (staging + Production) | |
| C9 | CAPTCHA protection: keep OFF until hCaptcha/Turnstile widget is added to staff sign-in + member OTP request (enabling alone blocks logins) | ⬜ post-launch | |

## D. Edge Functions & secrets
| # | Item | Status | Notes |
|---|---|---|---|
| D1 | Deploy exactly the reviewed functions to Production (no bulk deploy) | ⬜ Gate B | Staging versions: send-invitation v4, member-provision-access v4, member-otp-request v1, member-login v8, member-session-context v6, member-register v8 (+ later phases). |
| D2 | Production function secrets present (names only verified) | ⬜ Gate B | |
| D3 | Rate limiting / abuse control on public `member-register` and `member-otp-request` | ⬜ Phase 6 | |
| D4 | Production function set = exactly the reviewed launch list (`src/test/p1/launchScope.test.ts` DEPLOYED_REVIEWED, 15 functions); deferred-area functions must NOT be deployed; Production build without VITE_FEATURE_* flags | ⬜ Gate B | |
| D5 | Supabase plan for Production supports leaked-password protection (Pro) → enable it | ⬜ Gate B | Not available on free staging. |
| D6 | Re-enabling a deferred area (email/SMS/push/AI/media/livestream) = review + deploy its functions, set provider secrets in function secrets, then set VITE_FEATURE_<AREA>=true | ⬜ post-launch | **7 Dec AI:** the six AI functions now share `_shared/ai.ts` (staff of the church, Pro-only metering, no browser-chosen model); reviewed and deployed on staging only (RECOVERY_STATUS §25 A1). Production: deploy those six + `GROQ_API_KEY` (or the chosen provider) together with `VITE_FEATURE_AI=true`. **Media:** migration `20261207090000` (sermon reactions/views) also needed; pre-flight check 65. **Livestream:** migration `20261207110000` + `VITE_FEATURE_LIVESTREAM=true`; pre-flight check 66; existing streams start unpublished. **AI assistant:** also deploy `ai-assistant` (staging v1). |
| D7 | Canva redirect addresses for Production: Production `CANVA_REDIRECT_ORIGINS` = the live web address only (no `localhost`, no workers.dev); in the Canva developer portal remove the staging/local redirect URLs or use a separate Production Canva app | ⬜ Gate B | 18 Dec 2026: staging set to `http://localhost:8080,https://vestry-hub.victornguyodev.workers.dev` (user approved); canva-oauth accepts both, refuses an unlisted address (400 `redirect_not_allowed`). |

## G. Payments (user decision 2026-11-20: IntaSend)
| # | Item | Status | Notes |
|---|---|---|---|
| G1 | Payments and payment prompts (M-Pesa STK push) move to the **IntaSend API** | 🔧 staging: process-stk-push (IntaSend) + intasend-webhook deployed (inactive until secrets set); pages switched to intasend_enabled | Current code uses PayHero/Daraja: `supabase/functions/test-payhero-stk`, `payment-webhook`, `c2b-webhook`, `subscription-payment-webhook`, and Daraja/PayHero credential columns on `public.tenants`. Inventory all callers before replacing. |
| G2 | IntaSend **sandbox** keys for staging; live keys only for Production at Gate B | 🔒 user provides | Secrets go in Supabase function secrets only, never in the browser bundle, Git or tenants columns. |
| G3 | IntaSend webhook/callback signature verification + idempotent payment recording | 🔧 challenge constant-time + status-API confirmation + amount/currency match + idempotent event log (unit tests 6/6) | Callback URL must derive from `SUPABASE_URL` (A3 pattern). |
| G4 | Decommission or gate the PayHero/Daraja paths once IntaSend is verified | ⬜ Phase 10 | Preserve historical payment records. |
| G5 | End-to-end sandbox test: STK prompt → callback → persisted payment → ledger/receipt | ⬜ Phase 9 | No live transactions before Gate B approval. |
| G6 | **Business decision:** IntaSend model | ✅ 23 Nov: **one IntaSend account per church** (church accounts KYC-verified). Built: migration `20261123160000` (each church's secret key in Supabase Vault; webhook challenge stored as a hash; browsers see status only), `intasend-connect` (church admins; keys checked with IntaSend `GET /wallets/` before storing), `process-stk-push` + `intasend-webhook` use the church's own key and `?church=<id>` webhook; Settings → Payments rebuilt. | Each church: connect keys in Settings → Payments, then add the shown Endpoint + Challenge in IntaSend → Settings → Webhooks (event: Collection). |
| G7 | Member "cash" gift from the portal inserts `payment_status: confirmed` from the browser (today blocked by RLS → fails); should record `pending` for staff confirmation | ✅ 21 Nov | Member portal no longer writes cash/bank gifts (no self-confirmation); explains the finance team records them; submit only for M-Pesa. A "member-declared pending gift" queue for staff is a post-launch feature. |
| G8 | Register the webhook in IntaSend (Settings → Webhooks): URL `<SUPABASE_URL>/functions/v1/intasend-webhook`, event `collection_event`, same challenge as `INTASEND_WEBHOOK_CHALLENGE` (staging now, Production at Gate B) | 🔒 user | |
| G9 | **Church billing** per the quotation: Vestry's own IntaSend account | ✅ staging 28 Nov (`7e91bee`, migration `20261128090000`): Normal / Growth / Pro at 10,500 / 13,000 / 16,500 KSh, VAT inclusive, no free plan, no member/staff/branch caps; new churches pay the setup fee and first month before use; existing churches unchanged; payments confirmed by the IntaSend status API. Canary 4/4. | **Gate B:** set `VESTRY_INTASEND_PUBLISHABLE_KEY` / `VESTRY_INTASEND_SECRET_KEY` on Production; deploy `initiate-subscription-stk` and `intasend-webhook`; delete the retired `subscription-payment-webhook` if it is deployed there; the pre-flight checks 57–60 show how many existing churches have subscription rows. **Before or with the billing migrations on Production, apply `20261128120000_plan_allowances`**: Production runs a monthly `reset-monthly-credits` job that extends paid periods without payment (pre-flight check 61); that migration removes it. Then delete the `reset-monthly-credits` and `reset-email-quota` functions if deployed. Redeploy (or delete) `send-member-welcome`, `send-booking-confirmation` and `send-bible-reminder` on Production: the old versions send email/SMS without sign-in (O2, §24). A live subscription payment test (smallest: a KES 100 email top-up on an active plan) is still owed. |
| G10 | Public sermon previews | ✅ staging 28 Nov (migration `20261128100000`): anonymous visitors see published sermons' topic and first 10 sentences only. Canary passed. | |

## E. Permissions & security
| # | Item | Status | Notes |
|---|---|---|---|
| E1 | Member-data RLS matrix (member A cannot read church B data via portal APIs) | ✅ staging (§5 remaining items) | Link/session isolation already proven. |
| E2 | Staff can open Settings → Users and Add (UI); server denies | ✅ server-side denial + UI guidance (`a72d505`) | |
| E3 | `Users.tsx` browser insert into `public.users` path | ✅ browser inserts removed (`a72d505`) | |
| E4 | Provisioning authorisation aligned with `can_write_permission('member_management')` | ✅ staging (§5 remaining items) | |
| E5 | Provider credentials stored in plain `public.tenants` columns | ✅ staging: secret columns not browser-readable (`958ffc8`, 20261120200000); IntaSend keys must go to function secrets (G2) | |
| E6 | Supabase security advisor findings triaged | ⬜ Phase 5 | |
| E7 | Admin page load: `login_events` insert and `users.last_login_at` update denied (403) by RLS on every load | ✅ staging (`a72d505`, migration 20261120150000) | Silent; decide server-side recording (e.g. auth hook) vs. RLS grant. |
| E8 | Browser PATCHes `tenant_subscriptions.storage_used_gb` after uploads → 403 (RLS correctly denies); usage never recorded | ⬜ billing phase | Move storage accounting server-side (trigger on storage.objects or Edge Function). |
| E9 | `facilities_public_read_safe`: anyone can read all churches' active facilities | ✅ staging | Confirm intended for public booking page; scope by tenant slug if not. |
| E10 | `asset-images` / `facility-images` storage policies: any authenticated user may upload/delete any path | ✅ staging | Tenant-folder scoping like Phase 4 buckets. |
| E11 | Incident Management read-only gate uses `reports_analytics` permission | ✅ staging (§5 remaining items) | |
| E12 | `CommunicationsSettings.tsx` upserts `service_role_key` into platform-wide `automation_settings` from the browser (denied by RLS) | ✅ staging | Remove the call. |
| E13 | **Analytics RPCs were executable by anon with no caller check** (latent cross-church leak) | ✅ staging (20261120160000) | Production: verify the same functions/grants before Gate B; their bodies are broken (42883) → reporting phase. |
| C7 | `update-user-role` must be deployed to Production with the Phase 5 policy (was missing on staging) | ⬜ Gate B | |
| C8 | `member-provision-access` v5 (Phase 5 policy) to Production | ⬜ Gate B | |
| B9 | Run the E1 isolation matrix (RECOVERY_STATUS §5) and permissive-policy audit on Production before/after Gate B migrations | ⬜ Gate B | Script pattern: rolled-back txn, impersonate member/staff/admin of two churches. |

## F. Quality gates (blocks Gate A)
| # | Item | Status | Notes |
|---|---|---|---|
| F1 | CI `app-typecheck` green and **blocking** | 🔶 blocking via ratchet (no new errors); baseline errors still to burn down | ≥10 errors (announcements, types drift). `src/integrations/supabase/types.ts` regenerated from staging 20 Nov: 124 → 219 tables. |
| F7 | **6 tables referenced by code are absent on staging:** `chart_of_accounts` (Finding 22), `fund_transactions`, `invoices`, `journal_entries`, `journal_lines`, `payroll_payments` | ⬜ Phase 9 | Decide per table: create via reviewed migration vs. repoint code to existing tables. Verify Production schema separately. |
| F2 | Real browser E2E (disposable local Docker QA + preview bypass token) | ⬜ Phase 1 | |
| F3 | All 27 findings + 4 product items ACCEPTED | 🔶 20 accepted · 1 awaiting sign-off (27) · 6 deferred (10, 11, 12, 13, 15, 16) = 27 | Findings 1–9, 14, 17–19, 20 (non-AI), 21–26 ACCEPTED 20 Nov; 27 + Phase 10 product items STAGING_TEST_PASS; 10, 11, 12, 13, 15, 16 + AI part of 20 DEFERRED (user scope). **5 Dec:** 12, 13, 15 STAGING_TEST_PASS (media pages canary 3/3 on `d097ed1`, RECOVERY_STATUS §25 M3); awaiting user sign-off. Production needs migrations `20261205090000`–`120000` and `VITE_FEATURE_MEDIA=true` (D6). **7 Dec:** 16 STAGING_TEST_PASS for staff (livestream canary 2/2 on `6c51181`, §25 L1); member-side browser steps await a member sign-in code; awaiting user sign-off. |
| F9 | Storage buckets on Production: create `facility-thumbnails`, `incident-attachments`, `church-logos` via migration `20261120120000`; verify Production bucket list first (names/visibility may differ) | ⬜ Gate B | **5 Dec:** migration `20261205090000` creates `church-media` and `resources`, makes `facility-videos` public, and scopes 12 media/survey buckets to the church folder (RECOVERY_STATUS §25). Before applying on Production, pre-flight check 63 lists the open rules it replaces and check 64 must be 0 (files outside a church folder would become unreachable). |
| F8 | New churches get **no service request types** → requests unusable | ✅ staging (migration `20261120100000`) | Production: the migration's backfill seeds only churches with zero types — review the Production count first (Gate B rehearsal). |
| F4 | Untested Finding 1 paths canaried: CSV import, QR self-registration | ⬜ | |
| F5 | Full staging UAT sign-off | 🔒 user | |
| F6 | Release tag + exact SHA recorded | ⬜ Gate A | |

- 28 Nov: billing per the quotation (no free plan; caps only on storage 20/50/100 GB; pay to activate for NEW churches; existing churches unchanged; top-ups 500 emails KSh 100, 20 AI KSh 300; VAT inclusive; integrations on every plan). Subscription payer covers the IntaSend M-Pesa fee. `vestry-hub-ole7` Vercel project deleted (F-A7).
- 24 Nov: IntaSend fee — **giver pays** (`CUSTOMER-PAYS`, explicit in process-stk-push); giving pages show the fee note.
