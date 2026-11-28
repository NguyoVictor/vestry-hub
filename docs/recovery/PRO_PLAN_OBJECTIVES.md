# Pro plan: remaining objectives (28 Nov 2026)

Source: the Vestry Hub quotation (27 Oct 2026). Pro = everything in Growth + AI. Billing,
plans, setup fee and top-up purchase are done (`7e91bee`, see RECOVERY_STATUS §23).

| # | Objective | Quotation promise | State on 28 Nov | Blocked by |
|---|---|---|---|---|
| O1 | **Monthly allowances** | Email 1,000 / 3,000 and AI 300 a month; unused allowance does not carry over; "we notify you before you reach your limit" | Counters exist but nothing resets them safely. The old `reset-monthly-credits` cron (scheduled on Production) also **moved every paid period forward a month without payment**. No warning before the limit. The AI functions call a credit RPC (`reserve_ai_request`) that does not exist on staging. | — |
| O2 | **Automated email** (Growth, Pro) | Automated notifications through a configured service, metered | Compose/broadcast emails go through the metered queue (`reserve_communication_credits`), but the queue cron is off on staging and `VITE_FEATURE_APP_EMAIL` is off. Email automations (`process-email-automations`) send through Resend **without** metering. | Resend key on staging (done for Auth SMTP) |
| O3 | **Gmail / external email** | "where supported" | Does not exist. | Defer: the quotation lets us say at onboarding that it is not live yet. |
| O4 | **SMS** (church's own credits) and sender-name fee KSh 9,280 | Church tops up its own SMS | Africa's Talking functions exist, flag off. Sender fee is in the catalog but has no buy button. | Provider account and pricing model decision |
| O5 | **AI assistant, summaries, report drafting, trends** (Pro) | Answers authorised questions about the church's data; sees only what the asking person may see | Not built. Only generic text/sermon/email generators exist (behind `VITE_FEATURE_AI`, no provider key). | AI provider + key decision |
| O6 | **Storage cap 100 GB** (20 / 50 on lower plans) | Plan storage | Usage is computed on the server; uploads over the cap are not refused server-side. | — |
| O7 | **Plan changes** | Upgrade price applies from next billing date; downgrade with 30 days' notice | Upgrade starts a new period when paid (the church gets Pro at once); downgrade is scheduled to period end. | Confirm the upgrade behaviour is acceptable |

## Work order
1. **O1** (foundation for O2 and O5, and removes a billing bypass before Gate B).
2. **O5** AI assistant: server function that runs read-only data lookups **as the signed-in user** (RLS applies, finance stays restricted), metered through O1, Pro only; then summaries, report drafts, trends; UI.
3. **O2** email: meter automations, enable the queue cron, flag on per environment.
4. **O6** server-side storage refusal.
5. **O4 / O3** after the provider decisions.

## O1 design (migration `20261128120000_plan_allowances.sql`)
- `tenant_subscriptions.usage_resets_at`: the next reset. Paid churches reset on their billing-period boundary; churches created before billing reset on the 1st of the month.
- `private.reset_due_usage()` runs hourly in `pg_cron` (SQL only, no service token). It zeroes `email_used`, `ai_used` and `sms_used`. **It never touches `current_period_end`**, so only a payment can extend a paid period.
- Top-ups bought by the church are used after the monthly allowance. Whatever is left of a top-up carries over; the plan's unused allowance does not.
- Activation and plan changes reset usage and realign the reset date (trigger).
- The old `reset-monthly-credits` and `reset-email-quota` cron jobs are unscheduled and their functions removed.
- `reserve_ai_request` / `release_ai_request` (service role only): rate limit 10 a minute per person, refuse when the church is awaiting payment or lapsed, refuse at the limit.
- `reserve_communication_credits` refuses churches that are awaiting payment or lapsed.
- UI: admins see a warning at 80% and when used up (email and AI), with the reset date and a link to top-ups.
