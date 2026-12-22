# tech-lerato findings

## Summary

Lerato Mokoena (technician, no CoC permission) on a 390x844 touch phone, production build. Covered so far: J2 blocked drain end to end (route, on site, parts and labour, before/after photos, customer signature, complete), CoC refusal (UI and direct API), "ask the office for a quote", J3 leaking tap with the pay-now question, the emergency job (assigned live by the dispatcher), poor signal (10-12 s delayed API plus an offline blip), the week schedule and the other tabs, and a tech's reach into office URLs. The tech console is quick and clear and the key promises hold: prices never reach the phone, a tech cannot issue a CoC, and flaky signal produced no duplicates or lost data. The real defect is that the "Send invoice & pay link" button reports success for a customer with a phone but no email while nothing is sent.
The crew job J4 (van "Crew bakkie", no individual tech) showed up on her phone (home list, Wednesday on the week view), Bongani's note and part were visible when she opened it, and she added her own part, labour, note, photo and signature and completed it. The weak spot is that only the person who taps the buttons is clocked: Bongani gets no hours for the job.
Counts: 0 blocker, 3 major, 8 minor.

## Issues

### LERATO-01: "Invoice sent... customer got the pay link at •••0404" but nothing is sent to a phone-only customer

- Severity: major
- Blocks first sale: yes (many SA households have a cell number and no email; the office believes the invoice went out and nobody chases it)
- Where: tech console > job > Done tab > step 4 "Send invoice & pay link" (also the office "Send" on an invoice uses the same path)
- Steps: 1. Job J3 for Ms Khumalo (phone 071 555 0404, no email). 2. Complete the checklist-free flow, sign, tap "Send invoice & pay link".
- Expected: pay link goes to the customer's phone (SMS or WhatsApp), or the tech is told "customer has no email, nothing sent".
- Actual: green card "Invoice sent to customer. The customer got the pay link at •••0404." Invoice INV-00001 went to status SENT. NotificationLog has no row for it (every other message type is logged). Cause: the INVOICE_SENT branch only runs `if (customer.email && payload.invoiceId)`, and the WhatsApp send is nested inside the email check; there is no SMS fallback. The "sentTo" mask is built from the phone number regardless.
- Evidence: screenshots/tech-lerato/27-j3-send-invoice.jpg
- Code pointer: apps/api/src/services/notifications/notification.service.ts:~352 (INVOICE_SENT case), apps/api/src/modules/invoices/invoices.controller.ts:40 (maskContact), invoices.service.ts:270

### LERATO-02: Tapping a locked CoC form does nothing and the message does not say who to ask

- Severity: minor
- Blocks first sale: no
- Where: tech console > job > Work tab > Forms & compliance
- Steps: 1. Open any job as Lerato. 2. Tap "Plumbing CoC record" (shown with a padlock).
- Expected: a short explanation or toast, naming the person to ask (the owner/admin).
- Actual: the card is a dead tap. The static label "Restricted - needs 'Issue CoC' permission" is all there is. Server side the refusal is correct: POST /digital-forms/submissions returns 403 "You are not authorised to issue Certificates of Compliance. Ask an admin to grant this permission." (tested directly with her token). The CoC card is also shown on a blocked-drain job where it has no use.
- Evidence: screenshots/tech-lerato/15-coc-tap.jpg
- Note: the compliance control itself passes (no CoC could be created).

### LERATO-03: Picking a price-book item only fills the name box; a second tap on a small "+" is needed

- Severity: minor
- Blocks first sale: no
- Where: tech console > Work tab > Line Items
- Steps: 1. Type "jet" in "Search price book". 2. Tap "Drain jetting".
- Expected: item added (or clearly staged with an Add button labelled in words).
- Actual: the name is copied into the "Item" field and the grey "+" turns dark. Nothing is added until "+" is tapped. In my first attempt I picked two items in a row and the second overwrote the first. No price is shown, as intended, but there is also no confirmation of what is staged.
- Evidence: screenshots/tech-lerato/08-after-add-jet.jpg

### LERATO-04: Office pages open for a technician with misleading empty states

- Severity: minor
- Blocks first sale: no (data is protected, every API call returned 403)
- Where: /customers, /estimates, /invoices, /reports, /schedule (typed in the address bar)
- Steps: 1. Signed in as Lerato, open /customers.
- Expected: a "no access" page or redirect.
- Actual: the page renders with its action buttons ("New customer", "Record EFT batch", "Generate invoices", Sage export buttons) and says "No customers yet - Add your first customer", "No quotes here", "Couldn't load balances", "Could not load dispatch data". Console shows 403s ("You do not have permission to perform this action"). /jobs/<id> opens the office job page, whose cards run off the right edge of a 390 px screen. The bottom bar also has an "Inbox" tab that always 403s (/messaging/threads) and then says "No threads yet".
- Evidence: screenshots/tech-lerato/02-j2-detail-top.jpg, screenshots/tech-lerato/33-tab-Inbox.jpg

### LERATO-05: Start route sends a tracking ping that is rejected with 409

- Severity: minor
- Blocks first sale: no
- Where: tech console > Start route
- Steps: 1. Tap Start route on a job.
- Expected: no error.
- Actual: `POST /tracking/ping` returns 409 "Location is only shared while you're on the way to a job" on the first tap (the ping is sent in parallel with the status change, which is still in flight). Console shows the failed request; no UI error, so the first position of the trip is lost. On a slow network the 409 arrives 10 s later.
- Evidence: seen on J2, J8 and J3 (console errors list)

### LERATO-06: Delete (bin) buttons stay on line items after the job is invoiced; failure message is generic

- Severity: minor
- Blocks first sale: no
- Where: tech console > Work tab > Line Items on an invoiced job
- Steps: 1. Open J3 (invoiced). 2. Tap the bin next to "Call-out fee".
- Expected: no bin, or a clear "locked because invoiced".
- Actual: the server correctly returns 409 "This job has been invoiced, so its line items are locked..." and the item stays, but the phone only shows a banner "1 change failed to sync - tap to review", which sounds like a network fault.
- Evidence: screenshots/tech-lerato/29-j3-delete-after-invoice.jpg

### LERATO-07: Cancelled jobs stay on the technician's week schedule; times show in two formats

- Severity: minor
- Blocks first sale: no
- Where: Schedule tab (/my-schedule); Jobs home vs Schedule
- Steps: 1. Next week, tap Thu 24 and Fri 25.
- Actual: "Canceled - Replace shower mixer - Khumalo (cancel test)" and "Canceled - HOLIDAY TEST" are listed like real work. The same job reads "8:30 PM - 9:30 PM" on the Jobs card and "20:30" on the Schedule tab.
- Evidence: screenshots/tech-lerato/32-schedule-thu.jpg, screenshots/tech-lerato/30-schedule.jpg

### LERATO-08: "Finish the checklist and capture a signature" shown when there is no checklist and none can be added

- Severity: minor
- Blocks first sale: no
- Where: tech console, bottom bar above "Complete job" (all jobs in this run)
- Actual: every job here has "No checklist items were created for this job yet" yet the bar says to finish the checklist. The office cannot create checklist items either (see monday-office findings), and the tech has no way to add one. The hint is only noise until the signature is saved.
- Evidence: screenshots/tech-lerato/07-j2-pricebook-search.jpg

### LERATO-09: A logged job expense disappears from the phone, so the tech cannot tell it saved

- Severity: major
- Blocks first sale: no
- Where: tech console > Work tab > Job Expenses > Add expense
- Steps: 1. On J2 tap Add expense. 2. Description "PVC solvent cement and 110mm bend at Plumblink", amount 185.50, category, receipt photo. 3. Save expense. 4. Look at the card, then reopen the job.
- Expected: the expense appears in a list (description, amount, receipt) or at least a "saved" confirmation.
- Actual: POST /operations/jobs/<id>/expenses returns 201 and the row exists in the database with the receipt, but the card falls back to the empty text "Bought parts or materials for this job? Tap Add expense..." and still shows it after reopening. The component has no list of saved expenses and the app does not fetch one for techs (the office page's expenses call returns 403 for a tech). A plumber will assume it failed and enter it again, doubling the cost on the job.
- Evidence: screenshots/tech-lerato/36-expense-filled.jpg, screenshots/tech-lerato/37-expense-saved.jpg
- Code pointer: apps/web/src/components/dashboard/technician/expenses-card.tsx (props have no expense list)

### LERATO-10: Technician search returns every customer in the company, including archived ones

- Severity: minor
- Blocks first sale: no
- Where: search box at the top of the tech console
- Steps: 1. As Lerato type "Naidoo" (a customer on no job of hers).
- Expected: customers limited to those on her jobs (jobs are limited that way: the "jobs" list for Naidoo was empty).
- Actual: `GET /search?q=Naidoo` returns the customer records with name, email and phone, including the archived duplicate "Priya Naidoo". A technician can list the firm's whole customer base two letters at a time (one-letter queries return nothing). A POPIA question for firms that use subcontract plumbers.
- Evidence: screenshots/tech-lerato/38-search-naidoo.jpg

### LERATO-11: On a two-person (van) job only the technician who taps the buttons gets hours

- Severity: major
- Blocks first sale: no (but timesheets and tech earnings for crew jobs are wrong from day one)
- Where: J4 "Burst pipe in roof - Block A", van "Crew bakkie" (Bongani driver, Lerato member, no individual tech); Hours tab; TimeEntry table
- Steps: 1. Bongani adds a note and 2 m of copper pipe on his phone. 2. Lerato opens J4, taps Start route, Arrive on site, adds valve and labour, a note, an after photo, a signature, and Complete job.
- Expected: both crew members are clocked for the time on the job (or the app asks who was on it), or at least Bongani's phone shows the job as started/completed by Lerato.
- Actual: TimeEntry rows (TRAVEL 2 s, WRENCH 29 s) exist for Lerato only; Bongani has none for J4. Lerato's Hours tab counts the job, Bongani's cannot. Neither phone nor the notification list tells Bongani that his van mate started or completed the job (no Notification rows for him between 19:20:20 and 19:20:53). Lines and photos carry no "added by", only the notes are attributed ("Bongani Zulu", "Lerato Mokoena").
- Evidence: screenshots/tech-lerato/41-j4-en-route.jpg, screenshots/tech-lerato/43-j4-completed.jpg, screenshots/tech-lerato/44-hours-after-j4.jpg
- Note: the job itself worked sensibly for two people: both saw the same part list and notes, either can complete, the customer got one en-route, one started and one completed message.

## Product notes (what a small SA plumbing firm would find confusing, missing or would not pay for)

- Paying on the spot: the customer in J3 wanted to pay now. The tech's only option is "Send invoice & pay link". With online payments off there is no "customer paid cash" or "customer paid EFT" button for the tech, so a cash job needs the office to record it later. Cash/EFT-on-site is how most small SA plumbing firms get paid; this is the gap to explain before they buy.
- Labour is a line the tech types in ("Labour per hour", qty 1 or 2). It is not tied to the time on site that the Hours tab measures (I was on site 7 minutes). Fine for a plumber who bills by the hour, but the office will find the labour line and the clock disagreeing.
- Alerts only reach a tech while the app is open (toast within about 2 s: "New job assigned", "Job moved", "Job cancelled"). With no push keys there is no alert on a locked phone. An emergency call-out to a tech in a bakkie needs a push or an SMS; ask what the production setup does.
- Quote request works and is simple: the note goes to the office and Sipho, Thandi and Nomsa each got a "Quote requested from site" notification. The tech gets a "Quote requested / Ask again" state. There is no status afterwards (was it quoted?).
- The price book gives no stock parts (washers, 22 mm compression fittings) beyond the 10 items, so a tap job has only call-out and labour to add; the free-text "Item" box covers it but is added at R0 for the office to price.
- "Done today" is collapsed at the bottom of the home list; a plumber looking for the job he just finished must tap it open.

## What worked well

- Prices never reach the phone: the price-book response has no price fields, the job JSON line items hold name, quantity and type only, the picker shows no prices, the summary says "no prices shown". Server stored the right prices (R450, R1,250, R520 per hour) on the office side.
- Live dispatch: the emergency job (Spice Route Cafe, red EMERGENCY tag, top of the list) was on her home screen and in today's route; later assignments and cancellations showed as a toast and on the list within about 2 s without a refresh.
- Job flow: Start route > Arrive on site > Complete is clear, big buttons, timer, customer SMS at each step (en route, arrived, completed, WhatsApp summary all in NotificationLog).
- Photos tagged Before/After, customer signature on the phone saved first time (the customer-portal signature does not, see monday-office).
- Poor signal: with every API call delayed 10-12 s the UI updated at once ("Syncing 1 change..."), queued changes ran in order (status, then each line item) and nothing was sent twice. A photo upload retried after an offline blip was posted twice but the server kept one photo.
- CoC permission is enforced on the server with a clear message, so a non-PIRB plumber cannot issue a certificate.
- The week view shows the crew job (J4) on Wednesday for a van member; a crew job also appears on the van member's Jobs home list with the HIGH tag.
- Real-time channel is scoped correctly: a second logged-in session of Lerato saw job/note/photo/signature events only for her own crew job, and the code strips prices from technician copies.

## Harness steps (every DB write or non-UI workaround, with why)

- None written to the database. Reads only (Job, JobPhoto, JobLineItem, Invoice, NotificationLog, Notification).
- API call made outside the UI: one `POST /digital-forms/submissions` with Lerato's own token and an empty body to prove the server refuses a CoC (403). It is not something the UI offers.
- Test images: two screenshots were used as the "photos" (browsers cannot use a camera here).
- A second login for Lerato runs a background watcher (separate session) that logs what the open app shows.
- Note for other testers: reusing a saved session file after a script that did not save rotates the refresh token and signs the saved session out; always call `save()` (I had to log in again twice).

## Data created (IDs/numbers others need)

- J2 f31c2917 (Blocked drain, van der Merwe) COMPLETED: Call-out fee x1, Drain jetting x1, Labour per hour x1, photos BEFORE + AFTER, signature "Johan van der Merwe". No invoice yet.
- J8 fe4d706f (URGENT blocked kitchen drain, Spice Route Cafe) COMPLETED: Call-out x1, Drain jetting x1, Labour per hour x2, BEFORE + AFTER photos, signature "Mr Pillay-Naidoo (manager)". No invoice yet.
- J4 fa0b60e2 (Burst pipe in roof, Block A, crew van) COMPLETED by Lerato: 22mm copper pipe x2 (Bongani), 22mm pressure control valve x1, Labour per hour x1 (Lerato), notes by both, AFTER photo, signature "Mr Pillay (managing agent)". No invoice yet.
- Expense on J2: "PVC solvent cement and 110mm bend at Plumblink" R185.50 with receipt.
- J3 feaa0418 (Leaking tap, Khumalo) COMPLETED: Call-out x1, Labour x1, AFTER photo, signature, invoice INV-00001 (R1,115.50 incl VAT) status SENT, no payment recorded.
- Quote request note on J2: "whole drain line ... about 18 m, 110 mm pipe" (office notified).
