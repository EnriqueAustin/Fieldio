# Day-in-the-life launch test — 2026-12-17

Four persona agents (Sonnet 5.5 `worker-standard`), each a long-time ServCraft user, ran a working day on the local Aquaflow demo through the live API, reading the web code to judge what each role sees. Not clicked in a browser, not on a real phone.

| Persona | Role | Verdict | Score |
|---|---|---|---|
| Thandi | Office manager / dispatcher | Yes, with workarounds | 68 |
| Sipho | Plumber, tech mobile console | Yes, with workarounds | 68 |
| Marlene | Bookkeeper / owner (VAT, Sage) | Yes, with workarounds | 66 |
| Johan | Electrician admin + end customer | Yes, with workarounds | 62 |

**Overall: ~66/100. The daily core loop works end to end; not ready for paying customers until the P0s below are closed (~1 week of fixes) and S3/Resend/Twilio are provisioned.**

## P0 — fix before any real customer (✔ = hand-verified in code by orchestrator)
1. ✔ **Portal leaks cost prices.** `GET /public/portal/:token/jobs/:id` returns raw line items incl. `unitCost` (`apps/api/src/modules/portal/portal.service.ts:401`, `lineItems: true`).
2. ✔ **Photos have no job-ownership check.** Any tech can list/add/delete photos on another tech's job (`apps/api/src/modules/jobs/photos.controller.ts` — company check only).
3. ✔ **Dunning can't be switched off.** `automations.dunning` is never read by the dunning service; seeded templates use `{{customer.name}}`-style tags the interpolator doesn't fill → customers see raw braces.
4. **No SMS/WhatsApp STOP / opt-out** anywhere (legal requirement).
5. **POPIA:** `/privacy` and `/terms` 404; soft-deleted customer's portal link still shows their data; photo URLs are permanent public bucket URLs (`presignGet` unused); no customer data export.
6. **Cancelling a job notifies nobody** (tech or customer).
7. **Deactivated user's token keeps working** (auth middleware doesn't check active status) and there's no invite flow.
8. **Photo storage not configured → photo upload 503**, which also blocks the electrical CoC (needs 2 photos) and summary PDF links. Provision S3 before launch.

## P1 — money and paperwork (Marlene)
- ✔ Void then re-invoice is refused (`invoices.service.ts:82`).
- Sage CSV not accountant-grade: one line per invoice, VOIDs as positive, DRAFTs included, no credit notes/payments, no VAT codes; download stamps `exportedAt`.
- Tax invoice PDF lacks supplier physical address + company reg number.
- Statement closing balance drops invoices issued on `periodEnd` (R27,565.50 vs R28,983.50); bad dates → 500.
- Quote approval doesn't auto-create a job; bulk-generated invoices stay DRAFT with no bulk send; overpayment is a flag, not account credit; mixed numbering formats.

## P1 — office (Thandi)
- Phone search doesn't normalise numbers (`0836751241` finds nothing; `+27 83 675 1241` does) — the #1 way SA offices find customers.
- CSR role can't create a customer or a job.
- No "late jobs" on Today; no nearest-tech (suggest-techs scores everyone 100); no emergency override on double-book 409; customer not told when moved; free-slots can't ask for a specific day; quick job creates a duplicate property for returning customers; Ready-to-invoice hidden from DISPATCHER.

## P1 — field (Sipho)
- Before/after tag not stored on photo upload.
- Field-quote card silently hidden when the setting is off — show "ask the office".
- No pause reason; van stock match on exact name; tech can add van stock with no reason; tech can POST arbitrary `unitPrice` on free-text lines.

## What already beats ServCraft
- One-submit emergency job (customer + property + job + slot).
- Techs see zero money fields; strong cross-tech isolation on jobs.
- Offline queue: 7-day IndexedDB, idempotent ordered replay — a job completed in a dead zone survives restart.
- Status-driven clock, no timesheets. Server-enforced CoC permission. Quote → signed portal approval loop. Correct VAT maths, 30/60/90 aged debtors, credit notes, payment reversal.
- `DEPLOY.md` is a real runbook (Caddy HTTPS, nightly backups, Sentry).

## Deploy gaps
S3, Resend, Twilio/WhatsApp keys; Turnstile fails open if its secret is unset; backups stay on the same disk; no uptime monitor or web-side Sentry.

## Test data left in the local DB
Tagged `[OPS]`, `[TECH]`, `[MONEY]`, `[SETUP]`. Untagged changes: electrical CoC template added, kagiso granted `canIssueCoC`, demo company VAT/bank/logo set, a seeded plumbing CoC sent, a `[TECH]` line item with stored unitPrice 9999. Demo data is all November, so today's board is empty — reseed with current dates before any demo.

---
# Persona reports (verbatim)

# Thandi (dispatcher/office manager, 6 vans) - day on Fieldio [OPS]
Verdict: Could I run my day on this tomorrow? YES-WITH-WORKAROUNDS - 68/100
(Logged in once as dispatch@ (DISPATCHER); used refresh after. CSR/office views judged from route guards + code, not exercised live.)

## Timeline of my day
1. 07:30 Today view - WARN. `/` renders DispatchView (components/dashboard/dispatch-view.tsx): Scheduled today, Unassigned, Technicians out, New bookings, emergency banner, Today's run list. Fed by real endpoints (jobs?from/to, /schedule/unscheduled, /tracking/active-techs, /bookings), all return OK. Gaps: no "who is late / running behind" anywhere (grep for late/overdue in the view = nothing); "Ready to invoice" card only renders for ADMIN/OFFICE (`canInvoice`, page.tsx:131 - a DISPATCHER gets the stripped view). Seed data is all Nov so today was empty; I could not eyeball a populated board.
2. Burst-geyser phone call - OK with friction. Customer search by phone (no match), POST /jobs/quick created customer + property + EMERGENCY job + 12:00Z slot in ONE submit. On the form that is ~9 inputs (name, phone, street, city, title, priority, tech, start) + Submit = ~10 steps, then assigned in same form if tech picked. GET /schedule/jobs/:id/suggest-techs works, but every tech scored 100 with no distance - there is no "nearest" tech anywhere (no geo/van location in scoring). Quick page has no suggest-tech hook (only the board modal does). Assign via PATCH /schedule/jobs/:id -> ASSIGNED, appears on /schedule/events. Each quick job creates a NEW property even for the same customer/address (3 sites for Nomsa after my tests) - clutter.
3. Existing customer rings - mixed. Surname search works (/customers?search=Nel). **Phone search is raw substring on the stored string** (customers.service.ts:121-125): "083 675 1241" and "+27 83 675 1241" hit; "0836751241", "083 675 1241" typed as local, "6751241" all return 0. A caller-ID style local number finds nothing - this is a daily irritant. Global /search?q=0836751241 also 0. Customer page shows history (jobs/activity tabs), lifetime value, outstanding balance (summary.outstanding 700.35 for Fatima Nel - OK) and a "New job" button prefilled with customer/property. Booked follow-up next week via /jobs/quick existingCustomerId + existingPropertyId: OK. POST /jobs/:id/follow-up also works but creates an UNSCHEDULED job (no date picker), so it is a second step.
4. Reshuffle the board - OK. PATCH /schedule/jobs/:id moves tech/time. Overlap is blocked with 409 "Tech is already booked: <title>" (scheduling.service.ts:105-178) both on tech change and time change; a free slot moved fine. Hard block only: no "double-book anyway" override for an emergency, no soft warning. Tech gets notified (JOB_ASSIGNED / "Job moved" / "Job reassigned - no longer on your schedule" via notifyUser, scheduling.service.ts:190-240). The CUSTOMER is not told when the board moves their job (notifyScheduleChange only does users). Not verified delivery (push/in-app), only code.
5. Cancel / reschedule / edit - partly. Cancel (POST /jobs/:id/cancel w/ reason) works, job shows CANCELED, event goes non-editable and frees the tech's slot. **Cancel notifies neither the tech nor the customer** (no notify call in jobs.service cancel, ~L1795-1860) - the tech keeps driving to a cancelled job unless I phone. Reschedule via board/reassign dialog fine. **Editing address after creation: impossible from the job.** PATCH /jobs/:id schema (jobs.service.ts:42-51) only accepts title/description/priority/tech/van/dates; I sent addressLine1/city and got 200 with address unchanged (silently ignored). UI edit dialog (components/jobs/job-office-controls.tsx:113) = title, priority, description, note only. Address lives on the property (edit via customer > Sites), which would change it for all jobs at that site.
6. Public booking triage - OK. Public POST /public/bookings/:companyId -> shows in /bookings (NEW). Convert (POST /bookings/:id/convert) created customer + job; and for a repeat caller entered as "0825550199" it MATCHED the existing "+27 82 555 0199" customer (no duplicate) and mapped urgent->EMERGENCY. Nice. But the Convert button sends no body, so the job lands UNSCHEDULED/unassigned and needs a second trip to the board. CSR role is allowed to convert bookings; but CSR cannot create customers or jobs (routes/jobs.ts:19-20, customers.ts:15 restrict to ADMIN/OFFICE/DISPATCHER) - csr@ "phones" account cannot log a call as a job.
7. Week board / free slots for Thursday - WARN. /schedule has Board/Week/Calendar views (WeekBoard with leave blocks) - week events endpoint returned my 24 Dec jobs correctly. GET /schedule/free-slots takes only durationMin and returns the NEXT N slots across techs (`date=` is ignored); used only inside the quick-job form (NextFreeSlots). I cannot ask "who is free Thursday 10:00" without scanning the week grid by eye.
8. Bulk actions - OK. POST /jobs/bulk assign/reschedule/complete/cancel; JobsBulkBar on /jobs for ADMIN/OFFICE/DISPATCHER. I assigned 3 jobs with identical time slots to one tech: 1 done, 2 failed with per-job "Tech is already booked" (correct, honest partial result). Reschedule-to-date for 3 jobs: all done, keeps wall-clock time. Note bulk reschedule keeps each job's time so it can't stagger them.
9. 16:30 close-out - WARN. /jobs has a "To invoice" tab with count (counts.TO_INVOICE=34; /jobs?status=COMPLETED&uninvoiced=1 total 35) and status tabs for open work, and the home shows Ready-to-invoice (office/admin only). There is no "carry over to tomorrow" / unfinished-today view and no one-click "move all unfinished today to tomorrow" (bulk reschedule needs me to select them manually). As DISPATCHER I can list uninvoiced jobs but cannot raise the invoice (finance.ts:35 ADMIN/OFFICE only) - fine if office does it, a wall if I am the one-person office.

## Launch blockers (would send me back to ServCraft), ranked
1. Cancelling a job does not notify the tech or the customer (jobs.service cancel). Techs travel to dead jobs; customers get nothing.
2. Phone search doesn't normalise (local 0xx vs +27, no-space). Caller lookup is the first thing every call does.
3. Job address can't be corrected after creation (PATCH /jobs silently drops address; no UI). Wrong-address jobs are common.
4. CSR (phones) role cannot create a customer or job, so the "phones" account is read-only/booking-convert only.
5. No lateness view: can't see on the home board who is running behind or which jobs didn't start.

## Friction (daily annoyances)
- No "nearest free tech" - suggest-techs returns skill/leave/conflict only, all tied at 100; quick-job form has no suggestion.
- Double-booking is a hard 409 with no override for emergencies; customer not told of reschedules; bookings convert lands unscheduled; follow-up lands unscheduled.
- Quick job always creates a new property for returning customers unless you pick the site (existingPropertyId) - duplicates.
- Free slots cannot be queried for a chosen day/tech; "Ready to invoice" card hidden from DISPATCHER on home.
- Bulk reschedule cannot stagger times; no one-click roll-over of unfinished jobs.
- Seed/demo data is all November: today's board is empty, so demo never shows a busy day.

## Where Fieldio beats ServCraft
- One-submit "quick job" (find-or-create customer + site + job + tech + slot) with free-slot hints.
- Bulk assign/reschedule/complete/cancel with per-job failure reasons.
- Public booking -> customer-matching convert (normalised phone dedup, urgent->emergency) in one click.
- Skill/leave-aware tech suggestions, van/crew-aware conflict detection, leave blocks on the week board.
- Today home shows emergencies, unassigned, new bookings (with "oldest waiting" hint), ready-to-invoice in one screen; customer page shows balance + history + prefilled "new job".

---

# [TECH] Sipho, plumber in a bakkie: day on Fieldio
Verdict: Could I run my day on this tomorrow? YES-WITH-WORKAROUNDS, 68/100.
The core loop works and the money lockdown is solid. Two things stop it being a clean launch: photos don't upload on this server, and photo access has no ownership checks.

Everything below was run with curl as sipho@ / pieter@ against localhost:3001. Web behaviour is judged from reading the code, not from clicking. I logged in once per account.

## Timeline of my day
- ✅ Job list: `GET /jobs/assigned/me` returns my jobs with customer name, phone, address and lat/lng. I found no money fields in the list or in the detail (`GET /jobs/:id`).
  - ⚠️ It returns 34 jobs, many stale seed jobs from November. Two sit in ON_SITE since 6 and 7 Nov. The home screen groups them as overdue, today and upcoming. I did not see how it renders.
  - ⚠️ The customer object on the job also carries `leadValue` and `leadStage`. `leadValue` was null in my data, but it is a money-ish field a tech can reach.
- ✅ Job history at the property: `GET /jobs/:id/site-history` returns past jobs, tech names and note excerpts. Pieter gets 403 on my job.
- ✅ On my way: `PATCH /jobs/:id/status` EN_ROUTE.
  - A customer tracking token was created.
  - `onMyWaySentAt` was set.
  - `JOB_EN_ROUTE` is wired to the customer notification service (jobs.service.ts:1367).
  - The public tracker `GET /public/track/:token` returned job, tech first name and company phone.
  - I could not confirm an SMS or WhatsApp was actually delivered. That depends on provider config.
- ✅ On site: ON_SITE worked and arrival was stamped.
  - The clock was automatic: a TRAVEL entry, then WRENCH.
  - `/time-tracking` returned only my own 2 entries.
  - Location pings are refused when I am not EN_ROUTE (409 with a clear message).
- ✅ Line items:
  - Adding a price-book item with quantity works, and the response has no price. The price book is price-free for techs.
  - The web sends `unitPrice: 0` (use-line-items.ts:51) and the server fills the real price.
  - ⚠️ The API still requires `unitPrice` in the body (jobs.service.ts:66).
  - ⚠️ A free-text line from the web is priced at 0 and the office has to fix it.
  - ⚠️ A direct API call from a tech can set any `unitPrice` on a free-text line (I sent 9999). It isn't echoed back, but it is stored. The server should force 0 or ignore it for TECHNICIAN.
- ⚠️ Van stock:
  - `GET /vans/:id/inventory` works and has no cost. `POST .../use` deducted 1 from my own van.
  - Adding a price-book line "PTFE Tape Roll" did NOT deduct van stock, because the van item is named "PTFE Tape". Auto-deduction matches on exact name, not SKU. PTFE-01 is the SKU on both.
  - `POST .../adjust` let me add +50 with no reason or approval (I reverted it). That is a shrinkage risk.
- ❌ Photos:
  - `POST /media/jobs/:id/photos` returns 503 "Photo storage is not configured on this server". `S3_*` env vars are unset here, so nothing can be uploaded in this environment.
  - ⚠️ Before/after is not stored by the endpoint. The schema has `tag`, but the controller only saves `caption`.
  - Offline photo queueing exists on the client (use-photos.ts).
- ✅ Notes: `POST /jobs/:id/notes` takes `{message}` and works. Pieter is refused.
- ✅ Field quote (off by default):
  - `GET /company/me` shows `fieldQuoting.enabled=false`.
  - `POST /finance/estimates/field` returns 403 "Field quoting is turned off for your company. Ask the office to enable it."
  - ⚠️ In the UI the quote card is hidden entirely when it is off (work-tab.tsx). I would never know it exists or why it is missing. A one-line "Quoting is off, ask the office" would fix that.
- ✅ Form: submitted "Job Completion Report" with signature data. A missing required signature gives a clear message. Pieter is refused on my job's forms.
  - ⚠️ That template uses the legacy `name`-style schema. The signature has to be in both `data` and `signatureUrl`.
  - ⚠️ None of the 5 seeded forms is required for completion, so I did not exercise the required-form gate end to end. I only read the code (getMissingRequiredForm).
- ✅ Signature and completion gate:
  - `POST /jobs/:id/signatures` works.
  - COMPLETED without a signature returns 400 "Collect the customer's signature first".
  - With a signature, COMPLETED succeeds, and the response has no price fields.
  - The checklist gate is enforced server-side. This job had no checklist items, so I did not test it.
- ✅ Pause and resume:
  - PAUSED stops the clock. Resume to ON_SITE opens a new WRENCH entry.
  - ⚠️ There is no pause reason (such as "waiting for parts") in the API or the UI.
  - ⚠️ The server only allows pausing from ON_SITE. A pause from EN_ROUTE is rejected (jobs.service.ts:316).
- ✅ Offline (code read, not run on a phone):
  - The react-query cache and paused mutations are persisted to IndexedDB (providers.tsx, offline-db.ts). It is a 7-day cache, throttled to a write every 1s.
  - On app start it refreshes the session first, then `resumePausedMutations`. It also restarts mutations that were in flight at restart.
  - Each queued action has a stable Idempotency-Key, and a single scope keeps status, signature and form in tap order. Photo bytes are stored as IndexedDB blobs.
  - A job completed in a dead zone should survive a phone restart.
  - ⚠️ A kill within ~1s of the tap could lose the write. There is no `navigator.storage.persist()` call, so Android could evict IndexedDB under low storage.
  - ⚠️ The server's backwards-transition guard means a stale replay can't reopen a job.
  - ⚠️ If the refresh cookie (7 days) is gone, the queue stays stuck until I log in again.
- ✅ Isolation. Pieter gets 403 on my job read, status, notes, signature, site-history and forms, and on using or adjusting my van stock. Sipho gets 403 on all of these office routes:
  - `/customers`, `/customers/balances`
  - `/jobs`
  - `/users`
  - `/tracking/latest` and `/tracking/active-techs` (other techs' locations)
  - `/finance/invoices`, `/finance/invoices/aged`, `/finance/estimates`, `/finance/export`
  - `/statements`, `/credit-notes`, `/analytics/overview`, `/markup-rules`, `/flat-rate`
- ✅ End of day: nothing forced. There is no manual timesheet, and the "Hours" tab is read-only and derived from status.

## Launch blockers, ranked
1. Photo upload returns 503 here because storage is not configured. Set the `S3_*` env vars before launch, then retest. Photos are core to my day.
2. Photo endpoints have no ownership check (photos.controller.ts). `GET /media/jobs/:id/photos` only checks the company, so any tech can list any job's photos. Upload and `DELETE /media/photos/:id` have the same gap, so any tech can delete or add photos on another tech's job. Pieter listed photos on my job and got 200. Cross-tech tampering is possible once storage works.
3. Before/after tagging is not persisted. The UI needs it and the schema has `tag`, but the upload controller only saves the caption.

## Friction (daily annoyances)
- The quote card is invisible when quoting is off, with no hint why.
- No pause reason, so the office can't see "waiting for parts".
- Van auto-deduct matches on name, so price-book lines don't reliably consume stock.
- Anyone on a van can add stock freely with no reason.
- The tech can inject a price on a free-text line through the API.
- The job list is cluttered with old ON_SITE and overdue jobs, and the seed data predates today.
- The form template schema is inconsistent (legacy `name` vs `key`), and the signature has to be duplicated.
- Offline durability has no persistent-storage request.
- Photo upload returns 503 before any auth check, so a tech with no assignment gets a storage error instead of a 403.

## Where Fieldio beats ServCraft
- The clock is fully automatic from status (travel, wrench, pause). I never log hours.
- The server never gives a tech a price or cost (price book, line items, van stock, completion responses).
- The tech console handles bad signal properly: a persisted queue, idempotent replay, ordering and re-auth before replay.
- The customer gets a live tracker link when I tap "on my way".
- The completion gate is enforced server-side: signature, checklist and required forms.
- Per-user CoC permission, and tech-side field invoicing/quoting are company-gated.

Records I created are tagged [TECH]. They are on job d52be420 (now COMPLETED), including a line item with a stored unitPrice of 9999 that the office should delete.

---

# [MONEY] Marlene (books, VAT-registered CT plumber, ServCraft + Sage) — day on Fieldio

Verdict: Could I run my day on this tomorrow? **YES-WITH-WORKAROUNDS — 66/100.** The quote -> portal approve -> job -> invoice -> EFT -> credit note loop works and the VAT maths is right. Four things would make me nervous: void-then-re-invoice is blocked, dunning cannot be switched off, the Sage CSV is not accountant-grade, and the invoice PDF has no supplier address.

Records created, all tagged `[MONEY]`: quote 54b8056e (Kabelo Nkosi, R10,580 incl. VAT) converted to job 39734b84; invoices INV-00001 (VOID), INV-00003, INV-00004, INV-00005; credit note CN-2026003; a Rivonia Spar customer VAT number and billing address; a statement for Melrose Arch Gym.

## Timeline

1. **Morning, who owes me**
   - ✅ `GET /finance/invoices/aging` returns current / 1-30 / 31-60 / 61-90 / 90+ buckets with counts and a per-customer breakdown. Total debt is R527k and the buckets reconcile to the invoices.
   - ✅ `GET /statements/outstanding-customers` gives customer balances.
   - ✅ The web UI has `/invoices/aged` (aged-debtors.tsx), Statements and Credit Notes in the nav.
   - ✅ `POST /statements/build` works.
   - ⚠️ Statement closing balance was R27,565.50, but the real balance (aging and customer balance) was R28,983.50. I built it with `periodEnd` 2026-12-17, and invoices issued on that day are excluded. That is an end-date boundary bug in `statementsService.build`, so a statement run today is wrong by today's invoices.
   - ⚠️ `/statements/build` with a bad or missing date returns a 500 "Something went wrong" instead of a 400.
2. **Geyser quote**
   - ✅ Price book: 3 geyser items and 21 items with no cost price. Markup rules exist per category (Consumables 50%, Drainage 30%, Fixtures...).
   - ✅ `POST /finance/estimates` gave R9,200 + R1,380 VAT = R10,580, which is correct. The server does the maths.
   - ✅ `POST /estimates/:id/send` -> SENT. `POST /portal/customers/:id/portal-link` produced the customer link, which is valid for 30 days.
   - ✅ Customer side (`/public/portal/:token`): the dashboard shows the quote. `POST .../estimates/:id/approve` needs `signerName` and `signatureUrl` (a signature is mandatory) and the quote went to APPROVED.
   - ✅ The office sees `viewCount`, `firstViewedAt` and `approvedAt`, and `notifyStaffEstimateDecision` fires. Follow-up tracking exists (`quote-tracking.ts`, followups at 3, 7 and 14 days, and decline reasons).
   - ⚠️ Approval does not create a job. I had to call `POST /estimates/:id/convert`, which does produce a REQUESTED job.
   - ⚠️ `publicToken` on the estimate is null; the portal is per customer, not per quote. A quote link is the whole customer portal.
   - ⚠️ `POST /finance/estimates` takes a free-form `items` array. Nothing applies the markup rules or price-book prices server-side, so the UI must do it.
3. **Tax invoice**
   - ✅ `POST /finance/jobs/:id/invoice` snapshots supplier name, supplier VAT no (4123456789), customer name, customer VAT no and customer address. VAT is 15%: R2,220 -> R333 -> R2,553.
   - ✅ The PDF is headed "Tax Invoice" with number, issue date, due date, VAT numbers and an EFT banking block. It downloads at 200 `application/pdf`.
   - ✅ Send puts it in SENT and returns a pay link.
   - ⚠️ The invoice number sequence is `INV-00001`. The seed data uses `INV-2026-1035`. A fresh company restarts at 1 and mixes formats, and the seed invoices carry the old VAT number 4120298765. An auditor would flag the jump. `supplierCompanyRegistration` is null, so Reg no is missing on the PDF.
   - ❌ The PDF header has no supplier physical address (only phone, email and website), which SARS requires on a tax invoice. See `invoice-pdf.service.ts:46-54`.
   - ⚠️ New invoices stay DRAFT until Send. Payments are refused on a DRAFT ("not been sent yet").
   - ⚠️ I did not confirm an actual email or WhatsApp delivery; send returns success.
4. **EFT payments**
   - ✅ `POST /payments/invoices/:id/record` for a part payment gave PARTIAL.
   - ✅ An overpayment (R2,000 against R1,553 outstanding) was accepted: the invoice went to PAID with balance 0 and `metadata.overpayment=447`. The excess has no credit-on-account or refund workflow; it is only a flag.
   - ✅ `POST /payments/:id/reverse` (reason required) puts the invoice back to PARTIAL with the correct balance. The reversed payment is labelled status REFUNDED, which is misleading.
   - ✅ Void is refused while a payment exists ("refund or credit it first"), which is sensible. After reversing, the void worked.
   - ❌ **Re-invoicing after a void is blocked.** `POST /finance/jobs/:id/invoice` returns "This job's invoice was voided; re-invoicing a voided job isn't supported yet". The workaround is a credit note plus a manual invoice, and I found no manual-invoice endpoint.
   - ✅ Credit note: create -> issue -> apply works. R500 + VAT = R575, so the invoice balance went from R1,610 to R1,035. `/credit-notes` exists in the UI.
   - ⚠️ The credit note number format is `CN-2026003`, which is odd. I did not find a credit-note PDF.
5. **Pay link on phone**
   - ✅ `/public/payments/invoices/:token` returns items, VAT totals, company VAT number and EFT details. It returns 200, and an unknown token returns 404. `/pdf` returns 200 PDF, and the web page `/pay/:token` returns 200.
   - ✅ No PayFast or Stripe keys leaked. `paymentOptions.card` and `payFast` are false, so card payment is not configured in this environment; I could not test it.
6. **Bulk**
   - ✅ `POST /finance/invoices/bulk-generate` gave 2 created and 0 failed.
   - ✅ EFT batch matching is a strong feature: `bulk-match` matched `INV-00004` and "EFT PAYMENT INV 00005 SPAR" by reference and flagged `amountMismatch`. `bulk-record` then recorded both as PARTIAL (the UI is `eft-batch-dialog.tsx`).
   - ⚠️ bulk-generate leaves DRAFTs and there is no bulk send. Bulk-record on DRAFT invoices fails, so each one must be sent individually first. `bulk-match` ignores DRAFTs, which is silent.
7. **Dunning**
   - ✅ There is a rules UI at `/dunning` with Seed defaults, Run now and Delete (EMAIL, SMS and WHATSAPP at +3, +7 and +14 days). Reminders include a pay link and log a DunningEvent.
   - ❌ **I cannot turn it off.** The company setting `automations.dunning` (default false, in Settings) is never read by the API. The hourly `runSweep` (`dunning.service.ts:43`) runs on active rules for every invoice and sends to real customers. The only way to stop it is deleting rules, because the UI has no active toggle (the PATCH endpoint exists).
   - ❌ The seeded demo rules use `{{invoice.number}}` and `{{customer.name}}`, but `interpolate` only handles `{{\w+}}`. Customers would get raw braces. `seedDefaults` itself uses the correct tokens.
   - ⚠️ Reminders have no per-customer opt-out and no statement attachment (the `attachStatement` flag is unused).
8. **Sage export**
   - ✅ `GET /finance/export/sage/invoices` gives a CSV with filename, `from` and `to` filters, and a reconciliation view.
   - ❌ It is not accountant-ready:
     - It is one line per invoice, with the job title as description. There are no line items, no ledger account, no VAT code, and no customer VAT number.
     - VOID invoices export with positive Subtotal and Total (only Status says VOID), and DRAFT invoices are not excluded, so an import double counts.
     - Credit notes and payments are not exported at all (0 mentions of credit in `sageExport.ts`), so the books overstate debtors.
     - The date filter is on `createdAt`, not issue or tax date.
     - Downloading stamps `exportedAt` as a side effect, so a re-download marks everything exported.
   - ✅ Customers, expenses and job-costing CSVs exist.
9. **Reports**
   - ✅ `/analytics/dashboard` labels "Revenue (ex VAT)" and showed R23,880. That equals the sum of my four live invoices' subtotals, so ex-VAT and VOID/DRAFT exclusion are correct.
   - ✅ `/analytics/job-costing` has revenue on `ex_vat_subtotal`, labour, POs and expenses, margin, and a `revenueBasis` flag. `kpi` includes AR over 30/60/90.
   - ⚠️ Revenue ignores credit notes, so my R500 credit is not netted.
   - ⚠️ The default window is the month to date, so run it mid-month and it looks thin.

## Launch blockers (ranked)
1. Dunning cannot be disabled, because `automations.dunning` is not enforced and the seeded templates are broken, so customers get automatic broken emails. Fix: gate `runSweep` on the setting, add an active toggle in the UI, and fix the `{{invoice.*}}` tokens.
2. Void then re-invoice is "not supported yet". A wrong-customer invoice leaves no clean route.
3. The Sage CSV is not accountant-grade: voids and drafts are included, credit notes and payments are missing, and there are no lines, VAT codes or customer VAT numbers. Fix: exclude DRAFT, negate or skip VOID, and add a credit-note and a payments export.
4. The tax invoice has no supplier physical address and no registration number. Fix: add address to company billing and print it.
5. The statement period-end boundary bug gives wrong closing balances for same-day invoices.

## Friction
- Quote approval needs a manual Convert before a job exists.
- Bulk-generate gives DRAFTs and there is no bulk send.
- An overpayment is only a metadata flag, with no on-account credit.
- A reversed payment shows as "REFUNDED".
- Invoice and credit-note numbering formats are inconsistent (`INV-2026-xxxx`, `INV-00001`, `CN-2026003`).
- Card payment is not configured here, so I could not test it.

## Where Fieldio beats ServCraft
- EFT bank-statement batch matching with reference matching and amount-mismatch flags.
- Server-side VAT maths, with ex-VAT revenue that excludes VOID and DRAFT invoices.
- Quote view tracking and automatic follow-ups.
- A mandatory signature on approval, and decline reasons.
- The aging endpoint and UI, with a per-customer 30/60/90 breakdown.
- Payment reversal with a reason and an audit trail, plus void protection.
- A pay page with EFT details that leaks no secrets.

---

# [SETUP] Johan (owner-operator electrician, new admin, ex-ServCraft) - day on Fieldio
Verdict: Could I run my day on this tomorrow? YES-WITH-WORKAROUNDS - 62/100 (setup/admin side is solid; compliance is blocked in dev by missing storage and several POPIA/leak gaps exist)

Caveat: exercised via curl + code reading. Browser UI not clicked. Web page existence/nav checked in code only.

## Timeline
1. Company settings
- OK PATCH /company/me (admin only; tech gets 403): VAT number, EFT bank details, contact, logo (PNG/JPEG <=250KB, SVG rejected), invoice prefix (rejects "inv-1", needs A-Z0-9), business hours (rejects close<=open). Public invoice then showed VAT 4123456789, 15% tax, correct total (1300 -> 1495).
- FRICTION: VAT number is not validated at all ("ABC" saved). No SA 10-digit/leading-4 check (company-settings.ts billing.taxNumber).
- FRICTION: no SA company reg number shown on public invoice (null) unless set; fine but easy to miss.
- Modules on/off is NAV ONLY. company-settings.ts says "Direct URLs to a hidden module still work; this is a nav concern, not a permission." So "off" modules are not off server-side (all routers mounted unconditionally in server.ts:166-212). Acceptable for lean nav, but not a real switch.
- Notification templates: GET/PUT /notification-templates (admin). 5 events only: JOB_BOOKED, TECH_EN_ROUTE, JOB_COMPLETED, INVOICE_SENT, QUOTE_SENT; per-event enable, channel (EMAIL/SMS/WHATSAPP), subject, body with {{placeholders}}. Edit worked. FRICTION: PUT needs the entire notifications object (partial -> "Required" x5); unknown placeholder {{bogus}} was accepted and saved (I removed it).
2. Team
- OK POST /users (admin) creates user immediately with a password I type; PATCH role OFFICE->DISPATCHER worked; new user logged in; DELETE /users/:id = deactivate (status INACTIVE). Seeded INACTIVE/INVITED account (bongani) gets "Account is inactive" at login; I re-activated him via PATCH status ACTIVE.
- GAP: no invite email / set-your-own-password flow. Admin must invent and relay a password (users.service.ts createUserSchema.password).
- BLOCKER-ish: deactivated user's existing access token kept working (GET /customers = 200 after DELETE). Valid up to 15 min; middleware/auth does not re-check status. Refresh is blocked (auth.service checks status). A fired employee keeps access for up to 15 min.
- OK canIssueCoC: PATCH /users/:id {canIssueCoC:true} merges into permissions JSON. Seed: sipho, ruan, admin have it; kagiso did not. Kagiso submit of CoC template -> 403 "You are not authorised to issue Certificates of Compliance..." (server-enforced, digital-forms.service.ts:228-246). I then granted kagiso the permission (bongani/pieter remain without).
3. Price book
- OK POST /price-book/bulk {rows:[...]} (body must be {rows}, bare array 400s): 2 created, bad rows reported by row number; re-import by SKU updates (created 0, updated 1). PATCH price works; tech gets 403 on edit and list shows no prices to tech (stripped).
- FRICTION: row errors read "Required" / "Expected number, received nan" (not human). 
- OK markup rule created (POST /markup-rules, 40% on category). POST /markup-rules/calculate with {category,costPrice} returned markup:null (unclear expected input; didn't dig).
4. Compliance (CoC)
- OK: Library template "Electrical CoC record (SANS 10142-1)" added via POST /digital-forms/library/electrical-coc-record (29 fields, requiresCoc true). Nice: SANS-based, per-circuit table.
- BLOCKED in dev: template requires 2 photos + signature; photo upload returns 503 "Photo storage is not configured on this server" (no S3_* env). So a tech can NOT complete an electrical CoC in this environment; I could not generate/send an electrical CoC end-to-end. In prod this works only once S3 is configured.
- Used the seeded plumbing PIRB CoC submission instead: GET /digital-forms/submissions/:id/pdf = valid PDF (2.9KB, small - probably sparse); POST .../send -> email+whatsapp, masked recipients ("a***@icloud.com", "***********4567").
- OK public cert link /public/certificates/<id>.<token>/pdf: 200 application/pdf, Cache-Control private,no-store, nosniff. Tampered token, id-only, other submission id + this token, garbage -> uniform 404 "Certificate not found". Nothing else leaked. 
5. Customer side
- OK Public booking: GET /public/bookings/:companyId/windows (2h arrival windows, tz-aware), POST accepts, validates (name>=2, description>=5), rejects times that aren't offered windows. Booking landed NEW. Turnstile: assertHuman() is a no-op when TURNSTILE_SECRET_KEY unset (dev works); when set the form needs NEXT_PUBLIC_TURNSTILE_SITE_KEY (compose passes it as build arg, DEPLOY.md documents). RISK: fails OPEN if secret forgotten in prod.
- FRICTION: public booking URL needs the company UUID (/book/<uuid>); no vanity slug. Response to public POST returns the whole booking row incl. companyId/leadSourceId/depositPaid (minor).
- OK Job tracking: PATCH status EN_ROUTE by tech -> job.customerTrackingToken (40 hex). GET /public/track/<token> shows job title/status, first-name tech + avatar, customer name, street+city, company phone; bad token 404. etaMinutes null (no GPS ping in test). Tech avatar is a third-party dicebear.com URL (customer's browser pings a third party; also hurts offline).
- OK Portal: POST /portal/customers/:id/portal-link (30-day expiry) -> token; GET /public/portal/<token> shows customer, jobs, estimates, invoices. Cross-customer: portal token A + job of customer B -> 404; token B + job A -> 404; bad token 404. Isolation is good.
- LEAK (fix before launch): GET /public/portal/<token>/jobs/<jobId> returns the raw Prisma job row via include lineItems:true (portal.service.ts:401) => customer sees lineItems[].unitCost (the company's cost price, i.e. margin) plus companyId, techId, vanId, SLA/reminder/internal timestamps, customerTrackingToken. unitCost was null in my test but is filled when priced from the price book. Contrast: /public/payments/invoices/:token uses a clean whitelist (good).
- OK Invoice: job completion needed customer signature first (400 "Collect the customer's signature first" - good rule), then complete; POST /finance/jobs/:id/invoice -> INV-00002 DRAFT; send -> SENT; portal shows it with a publicToken; public pay page /public/payments/invoices/<token> = clean, VAT 195 on 1300; public invoice PDF 200. PayFast is sandbox in settings.
- Job summary PDF: POST /jobs/:id/summary-pdf = 200 {pdfUrl:null, bytes:2441} (generated but not stored without S3, so a "completed summary PDF" link to customer can't exist in dev).
6. Notifications
- Customer messages exist for: booking received/confirmed (JOB_BOOKED), on the way (TECH_EN_ROUTE w/ tracking link), job completed (JOB_COMPLETED), invoice sent (INVOICE_SENT with pay link), quote sent, 24h and 1h appointment reminders (reminders.service.ts), review request, dunning for overdue, CoC delivery (email+WhatsApp). Templates editable for the 5 events; reminders/dunning/review use their own text (dunning has own templates). No notification-log screen found via API for me (404 guess at /finance/notification-logs; did not find the real route).
- GAP: STOP / opt-out. No handling anywhere: twilio-webhook.ts and whatsapp-webhook.ts contain no stop/unsubscribe logic; schema has no opt-out/consent field. A customer replying STOP keeps receiving texts. POPIA/WASPA + Meta WhatsApp policy problem.
- WhatsApp: needs Meta-approved templates (8 listed in DEPLOY.md s8), SMS fallback if WhatsApp fails; solid design but a multi-day Meta approval process, so launch on SMS/email first.
7. POPIA basics
- GAP: /privacy and /terms return 404 on web. Register page says "agree to our Terms and Privacy Policy" with no pages. No privacy notice on public booking form either.
- GAP: no customer data export endpoint (GET /customers/:id/export = 404).
- BUG: DELETE /customers/:id is only a soft delete (deletedAt), and after deleting my customer the customer's portal token STILL returned their name/email/phone/jobs (GET /public/portal/<token> 200). "Delete" doesn't revoke public links nor erase data. 
- RISK: photos: storage.service.ts publicUrl() builds permanent public bucket URLs; presignGet exists but is never used anywhere. Photos shown on the portal are permanent, unauthenticated, guessable only by key - fine only if keys are random, but they never expire and can't be revoked. (Could not upload to test.) EXIF is stripped (good).
8. Deploy readiness
- GOOD: DEPLOY.md is a real runbook: Caddy auto-HTTPS (Let's Encrypt), compose with postgres healthcheck + restart unless-stopped, nightly pg_dump with 14-day retention (backup.sh), migrations auto-run on API start, create-company CLI, Sentry (server only, API @sentry/node), Turnstile, VAPID, real-phone checklist, WhatsApp setup. Public registration off by default.
- GAPS: backups stay on same disk (rclone cron only suggested, not automated); no uptime monitor; no Sentry in web app; S3 is mandatory in practice (photos, CoC photos, PDFs all fail without it); no privacy/terms pages; no STOP handling; email needs Resend domain verification; WhatsApp optional. Could host tomorrow on a 2vCPU VPS IF S3 + Resend + Twilio are provisioned (a day of setup) and the portal leak is fixed.

## Launch blockers (ranked)
1. Portal job-detail leaks unitCost + internal ids to customers (portal.service.ts:401 include lineItems:true / raw job). Whitelist fields.
2. No STOP/opt-out for SMS/WhatsApp (twilio-webhook.ts, whatsapp-webhook.ts, schema). Legal exposure.
3. POPIA: no privacy/terms pages, no export, "delete customer" leaves portal link + data live.
4. CoC cannot be completed without S3 configured (photo upload 503) - electrical CoC form requires 2 photos + signature; the whole compliance story depends on S3 being live and tested on the real host. Also summary PDF not stored/linkable without S3.
5. Deactivated users keep API access up to 15 min (access token not re-validated); admin must hand-relay a password (no invite flow) - OK for 2 staff, weak for offboarding.

## Friction
- Modules toggles are nav-only; direct URLs and APIs still work.
- VAT number unvalidated; notification PUT needs the full object; unknown {{placeholders}} saved silently; bulk import errors read "Required"/"nan".
- Booking link needs company UUID; email addresses not lower-cased on customer create (setup.Thandi@...).
- Only 5 editable templates; reminders/reviews not editable there.
- Turnstile silently off if secret missing.

## Where Fieldio beats ServCraft
- Server-enforced per-person CoC permission with a ready SANS 10142-1 electrical record and a PIRB plumbing one, tokenised public certificate link that leaks nothing.
- Tech never sees prices (list stripped server-side), tight role checks (tech 403 on company/pricebook edits), tech double-booking conflict check on job create.
- Customer portal + live tracking link + signature-before-complete + clean public pay page with VAT breakdown, all with strong cross-customer isolation.
- Booking windows driven by business hours, validated server-side.
- Real deploy runbook (HTTPS, nightly backups, Sentry) - ServCraft is SaaS so no equivalent, but you own your data.

Test data left behind (all tagged [SETUP]): customers Thandi (+deleted Other), 2 jobs, INV-00002 (SENT), price-book items SETUP-B20/SETUP-CALL, markup rule, booking from "Pat Public", user setup.tester (INACTIVE), electrical CoC template added to library (untagged), bongani re-activated, kagiso granted canIssueCoC, company VAT/bank/logo/contact set on demo company, POST /send fired on a seeded PIRB CoC submission.

---
