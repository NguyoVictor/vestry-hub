# Gate B — Production switch plan (rehearsed 19 Dec 2026)

**Status:** rehearsed locally and passing. **Nothing has been run on Production.** Each step in §4
needs the user's go-ahead in the release window.

## 1. Why a switch and not "apply the 62 migrations"

Read-only checks of Production (`churchapp`, `crjdsxxkspvdwknrmijs`) on 19 Dec 2026 showed:

- **History:** 298 of the repo's 360 migrations were recorded as applied, ending at `20261007093338`. 62 were still to apply.
- **Real contents disagree with that history.** Compared with staging, Production was missing:
  - 52 tables: sermons, Bible explorer, quizzes, store, staff leave and payroll, tax, livestream, song library, website and WhatsApp
  - 22 functions
  - 283 columns
- **Column types:** 70 columns differ in type.
- **Rehearsing the 62** on a restored copy failed at migration #1, #14, #21, #23 and further.
- **The repo's 360 migrations cannot build an empty database either.** `20260406000001` needs a table that has no migration.

Production holds only test data (28 churches, 23 staff, 34 members, 17 logins). The user decided
on 19 Dec 2026 to **start Production clean with exactly staging's structure**. Today's
backup keeps the old data.

## 2. Backup (done 19 Dec 2026, read-only)

`/Users/kushman/thinkpad/Vestry/backups/churchapp-2026-12-19/` holds roles, schema (public and private), all data (212 tables)
and a README. It is outside Git and private. Restore was tested: the local copy's counts matched
Production exactly. Storage files are not included (28 files, about 1 MB).

## 3. The switch kit

The kit is in `/Users/kushman/thinkpad/Vestry/backups/release-switch-2026-12-19/`. Every step runs as one transaction.

| Step | File | What it does |
|---|---|---|
| 1 | `01_clear.sql` | Stops the scheduled jobs. Deletes the test logins. Drops Vestry's objects in `public`, but not extension objects (`pg_net` stays). Drops the `private` schema. |
| 2 | `02_structure.sql` | Staging's schema, `public` and `private` (`supabase db dump` of staging, structure only). |
| 3 | `03_permissions.sql` | Brings permissions in line with staging (`supabase db diff` from a fresh copy to staging). |
| 4 | `04_post.sql` | Sign-up trigger on `auth.users`. 6 realtime tables. Plans (12) and storage plans (4) from staging. Buckets and the 42 storage rules. This project's own functions address and a **new** worker token, both in Vault. Deletes the old `vestry_internal_service_role_jwt` from Vault. The 5 scheduled jobs. Migration history set to all 360 applied. |

**Regenerate 02, 03 and 04 from staging just before the window** if staging has changed since 19 Dec.

**Rehearsal result:** restored the Production backup, then ran steps 1–4 as `postgres`. All four passed. Then I compared the result with staging:

| Compared with staging | Result |
|---|---|
| Tables (233) | Identical |
| Function bodies (228) | Identical |
| Storage rules (42) | Identical |
| Policies (761) | Same count. 12 differ only in how Postgres prints `ARRAY[...]` casts. |
| Constraints (778) | Same count. 29 differ only in that same printing. |

The smoke test ran through the local API (`smoke.mjs`) and passed **17/17**:

- **Sign-up:** sign-up creates the church and the admin, and onboarding names the church.
- **Isolation:**
  - Church B cannot read Church A's members, or write them.
  - A signed-out visitor sees no members.
- **Public data:** only active plans are public (7 of 12).
- **Workers:** the browser cannot start worker jobs.

Old Production buckets that staging lacks stay in place. With staging's storage rules, browsers can reach only the public ones.

## 4. Release window order (each step approved separately)

1. **Before the window:**
   - The user has the Production keys ready.
   - vestryhub.com DNS is on Cloudflare.
   - The GitHub `production` environment secrets are set (`PROD_SUPABASE_URL`, `PROD_SUPABASE_PUBLISHABLE_KEY`, `PROD_SENTRY_DSN`, `PROD_TURNSTILE_SITE_KEY`).
   - Regenerate the kit from staging.
2. **Database:** run steps 1–4 on churchapp (`supabase db query --remote=crjdsxxkspvdwknrmijs -f …`). Then run the same comparison against staging.
3. **Function secrets on Production.** Add:
   - `VESTRY_INTASEND_PUBLISHABLE_KEY` / `VESTRY_INTASEND_SECRET_KEY` (live)
   - `CANVA_REDIRECT_ORIGINS` = `https://vestryhub.com,https://app.vestryhub.com`
   - `MEMBER_AUTH_REDIRECT_ORIGINS`
   - `STAFF_INVITATION_REDIRECT_ORIGIN`
   - `VESTRY_TEAM_EMAIL`

   Remove later: `PAYHERO_*`, `LOVABLE_API_KEY`, `CANVA_REDIRECT_URI`.
4. **Functions:**
   - **Deploy (50, the staging set):** ai-assistant canva-api canva-callback canva-oauth daraja-callback daraja-connect
   data-download-request fetch-og-metadata fetch-sentry-issues generate-ai-content generate-ai-email
   generate-church-code generate-quiz generate-sermon get-active-sessions get-security-access-log
   initiate-subscription-stk intasend-connect intasend-webhook legal-signature-notify member-login
   member-logout member-otp-request member-portal-backfill member-portal-feed member-profile-update
   member-provision-access member-register member-session-context payments-recheck
   platform-admin-overview process-email-automations process-email-queue process-sermon-archive
   process-sms-queue process-stk-push register-device-token send-bible-reminder
   send-booking-confirmation send-communication send-invitation send-member-welcome
   send-push-notification sms-connect sms-send sozuri-delivery-webhook sync-member-profile
   transcribe-audio update-user-role website-consultation.
   - **Delete (42 old):** _shared-buildBrandedEmail africastalking-balance
   africastalking-delivery-webhook africastalking-sms at-sms build-branded-email c2b-webhook
   canva-refresh-token check-attendance-risk check-auth-format check-pledge-overdue
   create-admin-broadcasts-table create-staff-thread generate-child-qr-codes generate-receipt
   get-payhero-banks get-supported-banks initiate-payment invite-user member-auth-complete
   member-auth-start member-directory member-session notify-meeting-deadlines notify-task-deadlines
   on-signup payment-webhook pesapal-webhook receive-booking-response register-c2b-urls
   register-credentials register-payment-channel reset-email-quota reset-monthly-credits run-payroll
   send-whatsapp-message subscription-payment-webhook test-env test-payhero-api test-payhero-stk
   test-resend whatsapp-webhook.
5. **Auth settings (Production):**
   - Site URL and redirect allow-list for vestryhub.com (`/auth/invite`, `/auth/reset-password`, `/auth/callback`, `/auth/canva/callback`).
   - Magic-link template contains `{{ .Token }}`.
   - Custom SMTP is on (user: done).
   - Turnstile captcha (user: done).
   - Leaked-password protection is on (Pro).
6. **IntaSend:** register the Production webhook `https://crjdsxxkspvdwknrmijs.supabase.co/functions/v1/intasend-webhook`.
7. **Frontend (Gate A):**
   - Add the production build settings to `.github/workflows/cloudflare-deploy.yml`: Turnstile, feature switches.
   - Set `CLOUDFLARE_PRODUCTION_ENABLED=true`.
   - Make one merge of the recovery branch to `main`.
   - Attach the vestryhub.com routes.
8. **Live checks:**
   - sign up a church
   - activation payment (smallest)
   - member login by OTP
   - push notification
   - Canva connect
   - email
   - the church-isolation smoke test
   - Sentry receives errors

**Rollback before step 7:** restore the 19 Dec backup into churchapp (README in the backup
folder). After step 7, point the frontend back by reverting the merge.
