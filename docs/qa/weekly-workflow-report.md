# QA report: one working week at a plumbing firm

**Run:** 19 Dec 2026, against branch `marketing-screenshots` (commit `2925c45`).
**Firm simulated:** Mthembu Plumbing & Gas, Durban. Owner, dispatcher, office admin, two plumbers (one PIRB-registered), five customers.
**Plan:** [weekly-workflow-plan.md](weekly-workflow-plan.md). **Per-role detail** (every step, screenshot and code pointer): [findings/](findings/).

## Verdict

**Not ready to sell yet, but close.** A firm can run the whole week in Fieldio. We set up the company, quoted, booked, dispatched, worked jobs on phones (including fully offline), invoiced, took payments and ran reports. The field app is the strongest part. Offline work synced exactly once with the correct times, technicians never saw a price, and CoC permission is enforced on the server.

Two things a paying firm hits in week one would lose the sale:

1. **Customers can't accept a quote on their phone.** Every signature is rejected, and the quote they're asked to sign shows only a total.
2. **Invoices and reminders silently go nowhere for customers without an email address**, while the app says "The customer has been notified". That was 3 of our 5 customers, which is typical for South African households and small businesses.

Both are small, well-located code fixes (see [Must fix before the first sale](#must-fix-before-the-first-sale)). With those and the other six sale-blocking items fixed, Fieldio is sellable to a hand-held first firm.

|                                   | Blocker | Major | Minor | Blocks first sale |
| --------------------------------- | ------- | ----- | ----- | ----------------- |
| Unique issues (duplicates merged) | 2       | 23    | 34    | 8                 |

Raw counts per agent, before merging: Monday office 2/7/10, dispatcher 0/3/9, Bongani 0/2/9, Lerato 0/3/8, Nomsa 0/10/8, customer 1/3/10.

## How the week went, step by step

| Day | Step                                                           | Result                              | Notes                                                                                                                          |
| --- | -------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Mon | Owner first sign-in, company settings                          | Works                               | No getting-started guide (Q-11). Settings page is long and full of modules a plumber doesn't need on day one                   |
| Mon | Add team, give them logins                                     | Works                               | "Set a password" works with email off. Invite links can't be copied to send by WhatsApp                                        |
| Mon | Price book with cost and sell                                  | Works                               | CSV import and markup rules exist                                                                                              |
| Mon | PIRB CoC form, required on geyser jobs                         | Partly                              | Works only for jobs created from the "Geyser replacement" job type. A job made from a quote has no job type, so no gate (Q-05) |
| Mon | Customers, body corporate with two sites                       | Partly                              | Sites work. No account terms or contact person (Q-14)                                                                          |
| Mon | Quotes, good/better/best                                       | **Broken**                          | Options panel 404s (Q-09). No deposit field                                                                                    |
| Mon | Customer signs quote on phone                                  | **Broken**                          | Signature always rejected (Q-01). Quote shows totals only (Q-02). Decline works                                                |
| Mon | Book the week, two-person job                                  | Works                               | Two-person job needs a made-up "crew van". Conflict checks work. No public-holiday warning                                     |
| Tue | Tech: today list, navigate, call, WhatsApp                     | Works                               | Big tap targets. No geocoding, so "No map location" on every stop                                                              |
| Tue | On the way, arrive, tracking SMS                               | Works                               | Tracking ping 409 on Start route is harmless (Q-46)                                                                            |
| Tue | Checklist with a required item                                 | **Not possible**                    | The office can't add checklist items (Q-10)                                                                                    |
| Tue | Parts and labour, no prices shown                              | Works                               | No price or cost in any tech API response                                                                                      |
| Tue | Photos, CoC form and PDF                                       | Partly                              | CoC Submit button hidden behind the phone nav bar (Q-04). Reopening a submitted CoC shows a blank form (Q-12)                  |
| Tue | **Offline:** checklist, note, part, photo, signature, complete | **Works**                           | "5 changes will sync". Reopens from cache. Synced exactly once, completion time kept from the tap                              |
| Tue | Second tech refused CoC                                        | Works                               | Locked in the UI, 403 from the API                                                                                             |
| Tue | Tech asks the office for a quote                               | Partly                              | Stored, but the office never sees it after a reload (Q-06)                                                                     |
| Wed | Reschedule with customer notice                                | Works                               | SMS wording good. Notice options inconsistent (Q-37)                                                                           |
| Wed | Emergency call-out                                             | Works, slow                         | About 11 actions on 3 screens. Suggest-tech gives no times or reasons (Q-16)                                                   |
| Wed | Dispatch board live updates                                    | **Broken**                          | Tech status changes don't appear until a reload (Q-15)                                                                         |
| Wed | Two-person job from two phones                                 | Partly                              | Both can work it. Only the tech who taps gets hours (Q-17)                                                                     |
| Thu | Ready-to-invoice, invoices, VAT                                | Works                               | VAT correct on all 6 invoices. PDF has the SARS tax-invoice fields                                                             |
| Thu | Send invoice, customer opens and pays                          | **Broken for phone-only customers** | Nothing sent, app says it was (Q-03). Email customers: works, EFT details clear, balance updates                               |
| Thu | Record EFT payments, part payment                              | Works                               | EFT batch receipting works. No receipt sent to the customer                                                                    |
| Thu | Chase overdue invoice                                          | Partly                              | "Remind" re-sends the original invoice message (Q-07). Dunning is off and hidden from the office role                          |
| Thu | Credit note                                                    | Partly                              | Maths right. No PDF, can't be sent, invisible on a paid invoice (Q-19)                                                         |
| Fri | Reports: costing, timesheets, earnings                         | **Wrong numbers**                   | Job costing report shows a 100% margin (Q-08). Crew job missing from timesheets                                                |
| Fri | Sage export                                                    | Partly                              | Files open. Job-costing CSV uses sell price as cost (Q-21)                                                                     |
| Fri | Owner: "how did we do this week?"                              | Not answerable quickly              | No cash-collected figure, three different margins for one job (Q-22)                                                           |
| Fri | Public booking page                                            | Works                               | Office sees the booking. Christmas Day is offered as a slot, and letters are accepted as a phone number                        |

## Must fix before the first sale

These eight issues block a sale: a first paying plumbing firm would hit each one in week one and lose trust. All eight are confirmed in code or by reproducing them twice.

### Q-01 (blocker): Customer cannot sign a quote on the phone portal

Found by Monday office and customer agents (MONDAY-01, CUSTOMER-01).

- **Steps:**
  1. Send a quote.
  2. Open the link on a phone.
  3. Go to Estimates → Approve quote.
  4. Draw any signature and tap Approve & sign.
- **Actual:** "Validation failed". The API returns 400 `signatureUrl: String must contain at most 5000 character(s)`. The 800x240 canvas PNG is 6,406 characters when blank and 18 to 64 KB with a real signature, so every signature fails.
- **Workaround:** the office clicks "Approve" on the customer's behalf. That records only a typed name and no signature.
- **Fix:** `apps/api/src/modules/portal/portal.controller.ts:22` (`.max(5000)`). Raise the limit (e.g. 200 KB), or downscale or JPEG the canvas in `apps/web/src/app/portal/[token]/page.tsx:69`. The body limit (`API_BODY_LIMIT` 2 MB) is not the problem.
- **Evidence:**
  ![](screenshots/monday-office/64-portal-naidoo-signed.jpg)

### Q-02 (blocker): The portal quote shows only the total, with no line items

Found by Monday office and customer agents (MONDAY-02, CUSTOMER-02).

- **Steps:** open the quote link as the customer, then the Estimates tab.
- **Actual:** a card titled "Estimate #669ee571" with subtotal, VAT and total, plus Approve and Decline. The customer is asked to sign R10 453.50 without seeing what it covers. The API already returns the items; the portal type and render drop them.
- **Fix:** `apps/web/src/app/portal/[token]/page.tsx:110` (type) and `:352-420` (render). Also add a human quote number (Q-13).
- **Evidence:**
  ![](screenshots/monday-office/62-portal-naidoo-estimates.jpg)

### Q-03 (major → treated as blocker): Invoices never reach customers without email, but the app says they did

Found by Lerato, Nomsa and the customer agent (LERATO-01, NOMSA-01, CUSTOMER-03).

- **Steps:**
  1. Take a customer with a cell number and no email (van der Merwe, Khumalo, Spice Route).
  2. Send the invoice from the office, or tap "Send invoice & pay link" on the tech's phone.
- **Actual:**
  - The office sees "Invoice sent. The customer has been notified". The tech sees "The customer got the pay link at •••0404".
  - The invoice turns SENT, but no message is written to the log. The invoice gets no public token, so the customer's portal shows it with no Pay now and no way to open it.
  - The office believes the invoice went out and nobody chases it.
- **Cause:** `apps/api/src/services/notifications/notification.service.ts:360`. The `INVOICE_SENT` case is wrapped in `if (customer.email && …)`, WhatsApp is nested inside the email branch, and there is no SMS fallback. The "sent to" mask is built from the phone number regardless (`invoices.controller.ts:40`). The public token is only minted on the email path.
- **Fix:** send by SMS or WhatsApp when there is a phone number, always mint the pay link, and show the channel actually used (or "not sent: no email or phone").
- **Evidence:**
  ![](screenshots/tech-lerato/27-j3-send-invoice.jpg)

### Q-04 (major): CoC "Submit form" button is hidden behind the phone nav bar

Found by the Bongani agent (BON-03).

- **Steps:** on a 390x844 phone, fill in the PIRB CoC and scroll to the bottom.
- **Actual:** the button sits at y=780-832 and the nav bar at y=784-844, so only a 4px sliver shows. A thumb hits Jobs, Schedule or Hours instead. Every geyser job runs into this.
- **Fix:** bottom padding for the nav (plus the safe-area inset) on the form screen, or a sticky submit bar.
- **Evidence:**
  ![](screenshots/tech-bongani/22b-form-bottom.jpg)

### Q-05 (major): A job made from an accepted quote has no job type, so the CoC isn't required

Found by the Monday office agent (MONDAY-04).

- **Steps:**
  1. Create the job type "Geyser replacement".
  2. Make the PIRB CoC required for it.
  3. Approve a geyser quote.
  4. Open the job that is created.
- **Actual:** `templateId` is null. The Edit job dialog has no job-type field, so the geyser job can be completed without a CoC. The job title is auto-generated as "Kwikot 150L 600kPa geyser (+4 more)".
- **Fix:** let the quote carry, or ask for, a job type on conversion, and let the office set the job type on any job. The gate is at `digital-forms.service.ts:~390`.
- **Why it blocks a sale:** "CoC can't be forgotten" is the compliance promise a plumbing firm buys.

### Q-06 (major): The office never sees a tech's quote request (or any stored notification) after a reload

Found by the dispatcher, Monday office and customer agents (THANDI-03, MONDAY-06, CUSTOMER-13).

- **Steps:**
  1. Lerato taps "Ask the office for a quote" on the drain job.
  2. The office loads the app later.
- **Actual:**
  - Notifications are stored for all three office users, but the bell says "No new notifications".
  - The bell only shows live socket events.
  - Nothing appears in Quotes, Leads, Inbox or on the job.
  - Declined quotes and new web bookings behave the same way.
- **Fix:** load stored unread notifications into the bell, and put open quote requests on the job and the Today page.
- **Evidence:**
  ![](screenshots/dispatch-thandi/57-bell-after-quote-request.jpg)

### Q-07 (major): "Remind" on an overdue invoice re-sends the original invoice message

Found by the Nomsa agent (NOMSA-04).

- **Steps:** open the body corporate invoice (45 days overdue) and click Remind.
- **Actual:** a second `invoice_sent` email with no overdue wording, and the button says "Sent". For phone-only customers nothing goes out at all (same cause as Q-03).
- **Fix:** `apps/api/src/modules/invoices/invoices.service.ts:586` should use an overdue-reminder template and the SMS/WhatsApp channels.
- **Why it blocks a sale:** chasing late payers is a top reason trades firms buy software.
- **Evidence:** `screenshots/office-nomsa/31-remind-clicked.jpg`

### Q-08 (major): Reports → Job Costing shows 100% margins and contradicts the job page

Found by the Nomsa agent (NOMSA-12).

- **Steps:**
  1. Open J1 (geyser, R9 990 ex VAT, materials at cost R5 375).
  2. Compare the job page with Reports → Job Costing.
  3. Correct the tech's hours and reload both.
- **Actual:** the job page shows a 45.8% margin (39.4% after the hours correction). The report shows costs of R44.20 and a 100% margin, and doesn't change after the correction. The report counts only expenses and purchase orders as material cost, and takes labour from actual start/end instead of the labour entries. The Sage job-costing CSV gives a third figure (Q-21).
- **Fix:** `apps/api/src/modules/analytics/analytics.service.ts:181-196` should use the same calculation as the job page.
- **Why it blocks a sale:** the owner would price jobs from numbers that are wrong by a factor of two.
- **Evidence:**
  ![](screenshots/office-nomsa/54-jobcosting.jpg)

## All issues

IDs in brackets point to the role findings files, which have steps, actual results, screenshots and code pointers for every issue: [monday-office](findings/monday-office.md), [dispatch-thandi](findings/dispatch-thandi.md), [tech-bongani](findings/tech-bongani.md), [tech-lerato](findings/tech-lerato.md), [office-nomsa](findings/office-nomsa.md), [customer](findings/customer.md).

### Blockers

| ID   | Issue                                                                  | Role     | Blocks sale |
| ---- | ---------------------------------------------------------------------- | -------- | ----------- |
| Q-01 | Customer can't sign a quote on the portal (MONDAY-01, CUSTOMER-01)     | Customer | Yes         |
| Q-02 | Portal quote shows totals only, no line items (MONDAY-02, CUSTOMER-02) | Customer | Yes         |

### Major

| ID   | Issue                                                                                                                                                            | Role                   | Blocks sale                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------ |
| Q-03 | Invoice "sent" to phone-only customers, nothing goes out (LERATO-01, NOMSA-01, CUSTOMER-03)                                                                      | Office, tech, customer | **Yes, treat as blocker**      |
| Q-04 | CoC Submit button behind the phone nav bar (BON-03)                                                                                                              | Tech                   | Yes                            |
| Q-05 | Quote-created job has no job type, so CoC gate skipped; job type can't be set later (MONDAY-04)                                                                  | Office                 | Yes                            |
| Q-06 | Stored notifications never shown, so quote requests, declines and bookings are lost after reload (THANDI-03, MONDAY-06, CUSTOMER-13)                             | Office                 | Yes                            |
| Q-07 | "Remind" re-sends the original invoice message, silent for phone-only (NOMSA-04)                                                                                 | Office                 | Yes                            |
| Q-08 | Job Costing report ignores material cost and corrected hours (NOMSA-12)                                                                                          | Owner                  | Yes                            |
| Q-09 | Good/better/best options 404: web calls `/estimates/:id/options`, API serves `/finance/estimates/:id/options` (MONDAY-03; `estimate-options-panel.tsx:52,64,75`) | Office                 | No (send 3 quotes)             |
| Q-10 | Office can't add checklist items; no "required" item; job types can't hold a checklist (MONDAY-05, BON-11, LERATO-08)                                            | Office, tech           | No                             |
| Q-11 | No onboarding or getting-started checklist (MONDAY-11)                                                                                                           | Owner                  | No for a hand-held firm        |
| Q-12 | Reopening a submitted CoC shows a blank form and allows a second submission (BON-04)                                                                             | Tech                   | No                             |
| Q-13 | No human quote, job or invoice-style numbers for quotes and jobs, only `#uuid8` (MONDAY-07)                                                                      | All                    | No                             |
| Q-14 | No per-customer payment terms, contact person or customer type; due date not editable (MONDAY-08, NOMSA-07)                                                      | Office                 | No                             |
| Q-15 | Dispatch board ignores `job:updated`, so tech status changes don't show until reload (THANDI-01; `schedule/page.tsx:446-448`)                                    | Dispatcher             | No                             |
| Q-16 | Suggest-tech gives no times, distance or reasons; Assign leaves the job with no time (THANDI-02)                                                                 | Dispatcher             | No                             |
| Q-17 | Two-person (van) job: only the tech who taps gets hours; missing from Timesheet and Tech Earnings; the other tech isn't told (LERATO-11, NOMSA-14, BON-08)       | Tech, owner            | No                             |
| Q-18 | Expense logged by a tech saves but never shows on the phone, so it gets re-entered (LERATO-09)                                                                   | Tech                   | No                             |
| Q-19 | Credit notes: no PDF, can't be sent, invisible on a paid invoice (NOMSA-06)                                                                                      | Office                 | No                             |
| Q-20 | Customer statement has no letterhead or bank details and is a browser print page (NOMSA-08)                                                                      | Office                 | No                             |
| Q-21 | Sage job-costing CSV uses sell price of materials as cost (NOMSA-13)                                                                                             | Office                 | No                             |
| Q-22 | Owner dashboard can't answer "how did we do this week" (no cash collected, conflicting margins) (NOMSA-15)                                                       | Owner                  | No                             |
| Q-23 | Dunning off by default, invisible to the OFFICE role, page fails silently; first message to a 45-day debtor is "Final notice" (NOMSA-05, NOMSA-16)               | Office                 | No                             |
| Q-24 | Portal has no job detail, so "view photos in the portal" leads nowhere; CoC not findable later (CUSTOMER-04)                                                     | Customer               | No                             |
| Q-25 | Tech can't record cash or EFT paid on site; only option is a pay link (LERATO product note)                                                                      | Tech                   | No, but explain it in the demo |

### Minor

| ID   | Issue                                                                                                                                   | Source                                             |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Q-30 | No public-holiday, closed-day or out-of-hours warning; booking page offers Christmas Day                                                | MONDAY-09, THANDI-04, CUSTOMER-05                  |
| Q-31 | Customer SMS/email have no company name; money as "ZAR 10453.50"                                                                        | MONDAY-10                                          |
| Q-32 | Money and date formats differ between screens (R 2093.00 / R 2 093,00 / R 11488.50; 2026/12/19 vs 19 Dec 2026); 12h and 24h times mixed | CUSTOMER-08, NOMSA-10, BON product note, THANDI-09 |
| Q-33 | Office pages open for techs with misleading empty states; `/jobs/<id>` shows "RNaN" and scrolls sideways (APIs return 403, no leak)     | BON-01, BON-10, LERATO-04                          |
| Q-34 | Dispatcher sees cost and margin and can open invoices, company settings and reports; KPI page blank                                     | THANDI-11                                          |
| Q-35 | Office role shown Team, Company and Price Book pages it can't use                                                                       | NOMSA-18                                           |
| Q-36 | Archived customers still in lists, dropdowns, tech search and the Sage export                                                           | NOMSA-11, LERATO-10, NOMSA-17                      |
| Q-37 | Customer-notice options inconsistent (board checkbox, dialog, none on bulk); SMS sent to a landline                                     | THANDI-05                                          |
| Q-38 | Jobs search doesn't match phone numbers; CSV export has status codes and UUIDs only                                                     | THANDI-06, THANDI-07                               |
| Q-39 | Map starts on Johannesburg; day board shows about 3 hours with the map open                                                             | THANDI-08                                          |
| Q-40 | Emergency priority and status colours not explained                                                                                     | THANDI-10                                          |
| Q-41 | Tech can't correct a line-item quantity; price-book pick needs a second tap on "+"                                                      | BON-05, LERATO-03                                  |
| Q-42 | Duplicate "Waiting" thumbnail after photo upload                                                                                        | BON-06                                             |
| Q-43 | Offline banner says "Syncing…" while still offline; log out offline does nothing                                                        | BON-07, BON-09                                     |
| Q-44 | Locked CoC form: tapping does nothing, no "ask who" message                                                                             | LERATO-02                                          |
| Q-45 | Delete buttons stay on invoiced line items; generic failure message                                                                     | LERATO-06                                          |
| Q-46 | Location ping fires before the status change and gets 409 on Start route                                                                | BON-02, LERATO-05                                  |
| Q-47 | Cancelled jobs stay on the tech week schedule                                                                                           | LERATO-07                                          |
| Q-48 | Company email overprints "BILL TO" on the invoice PDF; PDF header overlap                                                               | NOMSA-02, CUSTOMER-07                              |
| Q-49 | No payment receipt sent when a payment is recorded                                                                                      | NOMSA-03                                           |
| Q-50 | Quotes "pipeline value" counts declined and approved quotes                                                                             | NOMSA-09                                           |
| Q-51 | Overdue list: wrong link, vague age, unformatted amounts                                                                                | NOMSA-10                                           |
| Q-52 | Sage receipts lose the bank reference                                                                                                   | NOMSA-17                                           |
| Q-53 | Invoice line columns collide at 390px in the portal                                                                                     | CUSTOMER-06                                        |
| Q-54 | Overdue invoice and expired-link pages give the customer nothing to act on                                                              | CUSTOMER-09                                        |
| Q-55 | Tracking page after the job: stale "Scheduled", first name only, no logo                                                                | CUSTOMER-10                                        |
| Q-56 | Job-summary PDF shows the ex-VAT subtotal and internal quote wording                                                                    | CUSTOMER-11                                        |
| Q-57 | CoC PDF layout (orphaned heading, 4th page holds only the signature block)                                                              | CUSTOMER-12, BON product note                      |
| Q-58 | Booking page accepts letters as a phone number; long text gives a bare "Validation failed"                                              | CUSTOMER-05                                        |
| Q-59 | POPIA notice is generic and not shown where data is captured; no opt-out of messages                                                    | CUSTOMER-14                                        |
| Q-60 | Small wording issues on the board and in result messages                                                                                | THANDI-12                                          |
| Q-61 | Techs get a push for every move, even several within 20 seconds                                                                         | THANDI product note                                |
| Q-62 | Paid invoices still offer Resend and Copy pay link                                                                                      | NOMSA product note                                 |
| Q-63 | "Total time on job" counts from Start route (driving), not arrival                                                                      | BON product note                                   |

## Product: what a plumbing firm would find confusing or missing before paying

**Getting paid is where the product is weakest, and it's what the firm buys for.**

- **Deposits:** a R10k geyser job normally takes a deposit. Quotes have no deposit field, and the database allows one invoice per job, so there's no deposit + balance flow.
- **Payment on site:** most small SA plumbers are paid by EFT or cash on site. The tech can only send a pay link, and the office records the payment later. Add "Customer paid: EFT / cash / card" on the phone.
- **WhatsApp/SMS first:** invoices, reminders and receipts must go by SMS or WhatsApp with a short pay link, with a "Copy payment link" for the office. Email-only doesn't fit customers who have a cell number and no email (Q-03).
- **Chasing:** reminders should say "overdue", escalate politely (not open with "Final notice"), be visible and switchable by the office admin, and show what was actually sent and how.
- **EFT customers:** want a "copy account number" button and an "I've paid / upload proof of payment" button on the pay page.

**The quote step needs to feel like a real quote.** Line items, scope and exclusions text, the site address, the company logo and bank details, a deposit, a human number ("Q-1042"), and "ask for changes". A body corporate needs account terms and a managing-agent contact.

**Compliance wording.** Fieldio produces a "Plumbing Certificate of Compliance Record" and the plumber types in the PIRB certificate number. Plumbers will ask, "Do I still log it on the PIRB site?" Say so on the form, and check with PIRB that the wording is acceptable before marketing "PIRB CoC included". The customer receives the CoC once by link and can't find it again in the portal.

**Day-one set-up.** About 30 fields across five screens with no guide. Settings → Company mixes VAT and bank details with Xero, WhatsApp, PayFast and 17 module toggles. A four-step "Getting started" list (company, team, price book, first customer) would remove the first hour of confusion. "Job type" for the CoC rule is the Job Templates feature, which a plumber won't guess.

**Two-person jobs.** A firm with one bakkie per tech has to invent a "crew van" to send two people. The job then appears on a separate board row, only one tech gets hours, and the other isn't told. Firms need "add a helper to this job".

**Dispatch.** There's no Emergency button. Suggest-tech should say who can be there soonest. The board must update live (Q-15). Addresses aren't geocoded, so route order and distance can't work. A Google key (or another geocoder) is needed in production.

**Numbers the owner trusts.** The job page's costing is good. The Reports tab, the Sage CSV and the dashboard each give a different margin for the same job. On Friday the owner wants: invoiced, collected, outstanding, jobs done and gross profit, on one screen.

**Roles.** The dispatcher sees margins and company settings. The office admin can't see dunning but can reach pages she can't use. Firms will ask who can see profit, so decide the defaults before selling.

**Things firms will like and that are worth showing in a demo:** the phone app (big buttons, Navigate, Waze and WhatsApp links, offline that just works, hours from status with no timesheets), technicians never seeing prices, CoC permission per person, the Today page, bulk "move jobs to another day" for rain days, EFT batch receipting, correct 15% VAT, a SARS-compliant tax invoice PDF, and the public booking page.

## What worked well

- **Offline field work** (the riskiest feature) passed. Five changes were queued with an accurate banner, the app reopened from cache, everything synced exactly once, and the completion time came from the phone tap, not the sync.
- **Price hiding for techs** holds server-side. No price or cost field appears in any tech API response, and a tech-supplied unit price is ignored.
- **CoC permission** is enforced: locked in the UI, and the API returns 403 for a tech without permission.
- **Portal security:** tampered tokens and other customers' invoice IDs return 404. Replayed approve and decline calls are refused. No cost, internal or cross-customer data appears in portal JSON.
- **Poor signal** (8-15 s delays and flapping connection) caused no double submissions and no lost data.
- **Booking page:** a double tap creates one booking, script tags are escaped, and the office sees the booking on the Today tile.
- **Scheduling:** double-booking checks work for techs and vans, the reschedule SMS wording is good, and schedule edits from another office user arrive in under 1 second.
- **Invoicing:** VAT arithmetic is right on all six invoices, part-payment balances update in the portal, and EFT batch receipting works.

## Not covered, and limits of this run

- **Push notifications, real SMS, WhatsApp, email and card payments:** all keys were off, so we checked only the logged dev-stub messages. Real-phone push on a locked phone is untested (DEPLOY.md §7 covers it).
- **Real devices:** Playwright Chromium emulating a 390x844 Android phone. No iOS Safari, no real camera, no GPS movement, so the live "on the way" ETA and map were not seen.
- **Time compression:** the week was booked on Mon 21 to Thu 24 Dec, and jobs were pulled forward to Sat 19 Dec to be worked (which also tested rescheduling). Overdue was simulated by back-dating one due date.
- Photo markup is not offered on the tech phone. Checklist ticking couldn't be tested because no checklist can be created (Q-10).
- **Not tested:** a server-side bypass of the CoC gate on a gated job, and Xero.

## Test environment and harness steps

- **Database:** `fieldio_qa` (new, migrations only, no seed). `fieldio` and `fieldio_demo` were not touched.
- **Company:** created with `apps/api/scripts/create-company.ts`.
- **Servers:** `qa-api` (port 3021), `qa-web` (production build in `apps/web/.next-qa`, port 3020) and `qa-s3` (a file-backed S3 stand-in in the session scratchpad, so photos and PDFs worked). These are in `.claude/launch.json`.
- **Outbound keys:** Stripe, Resend, Twilio, WhatsApp, VAPID and Sentry were all empty, and PayFast was off. Nothing left the machine.
- **Test logins:** `sipho@`, `thandi@`, `nomsa@`, `bongani@`, `lerato@mthembu-qa.test` all use the same test password, which is kept in the QA scratch brief and not in the repo.
- **Agents:**
  - Wave 1: Monday office (1 agent).
  - Wave 2, in parallel: dispatcher, Bongani, Lerato.
  - Wave 3, in parallel: office finance + Friday reports, customer.
  - All ran Playwright scripts against the real UI.
- **Harness steps (not app behaviour):**
  - Owner password set in the DB, because the create-company temporary password wasn't captured.
  - Thandi's invite token set in the DB, because invite links can't be copied with email off; this is itself a finding.
  - INV-00006 due date back-dated 45 days.
  - The van der Merwe portal token was briefly expired and then restored.
  - Customer links were read from the API log or DB, because messaging was off.
