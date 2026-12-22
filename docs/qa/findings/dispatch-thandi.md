# dispatch-thandi findings

## Summary

Thandi Nkosi (dispatcher, 1440x900) worked the office side on Saturday evening 19 Dec while Bongani and Lerato ran jobs on their phones. Covered: moving J1/J2/J3 to today (reschedule dialog and drag), geyser job J7 onto Bongani by drag, an emergency job for Spice Route Cafe (quick job, suggest tech, drag onto Lerato), live board status, reschedule with customer notice (drag, dialog and bulk), moving J6 from the unscheduled list, cancel with reason, clash / out-of-hours / holiday warnings, jobs list search/filters/bulk/export, inbox/leads/bookings/bell for the tech's quote request, the Naidoo customer record, and dispatcher access to other pages.
Verdict: the board is quick and pleasant (drag and drop, quick view, van and tech double-booking warnings, SA-friendly SMS wording, emergency badge in the jobs list, bulk "move to another day"). The weak spots are the live status updates on the board (tech progress does not push), the tech's quote request that nobody would ever see, and thin "suggest tech" / out-of-hours guidance.
Counts: 0 blocker, 3 major, 9 minor. 1 issue blocks the first sale (THANDI-03).

## Issues

### THANDI-01: Dispatch board does not update when a technician changes job status (stale until reload)

- Severity: major
- Blocks first sale: no (the "Refresh live data" button and a reload fix it, but "live dispatch" is the headline promise)
- Where: /schedule (Dispatch Center), Day board and the "On the road / Jobs today" tiles
- Steps: 1. Thandi opens /schedule (Sat 19 Dec) and leaves it open. 2. Bongani and Lerato move jobs EN ROUTE, ON SITE, COMPLETED on their phones. 3. Watch the board for a minute.
- Expected: block colour, tech lane label (Scheduled / On site) and the tiles change within seconds.
- Actual: no change. Example: Bongani's J7 went EN ROUTE 21:04:23, ON SITE 21:04:25 and COMPLETED 21:06:42 (DB); the open board stayed blue/amber and the tile read "5 jobs today / 4 completed" until a reload (checked until 21:07:38). The same earlier with J8/J3 (DB changes 20:58 to 21:00, board unchanged). The board only refreshed when something the dispatcher did triggered a refresh (my own drag at 20:53:14 and my reschedule at 21:04:32 pulled in the tech changes with them). Schedule changes made by another office user do arrive instantly (J6 reschedule shown within 0.2 to 0.5 s), and the websocket stays connected, so only status changes are missing.
- Evidence: screenshots/dispatch-thandi/20-live-08.jpg (page opened at 20:51 and never reloaded, captured at 21:00:29 when the DB had 4 of 5 jobs COMPLETED: tile still says "1 completed", lane says "Scheduled"); screenshots/dispatch-thandi/26-map-team.jpg ("0 on site" while J1 was ON_SITE). Polling logs are in my scratchpad, not the repo.
- Code pointer: apps/web/src/app/(dashboard)/schedule/page.tsx:446-448 listens only to `job:created`, `schedule:updated`, `tech:location`; status changes are emitted as `job:updated` (apps/api/src/modules/jobs/jobs.service.ts:2066, :2115, :2218) which the board never subscribes to.

### THANDI-02: "Suggest tech" gives no times, no distance and no reasons; "Assign" leaves the job without a time

- Severity: major
- Blocks first sale: no
- Where: Dispatch Center > Unscheduled card > Suggest tech (and the job quick view)
- Steps: 1. Create an Emergency quick job for Spice Route Cafe. 2. On the board click Suggest tech. 3. Click Assign next to Lerato.
- Expected: a ranked list with who is free and when, how far, and the job landing on that tech's row.
- Actual: both techs listed with "No specific skills required" and "Job address has no map location" (addresses typed by the office are never geocoded, so distance can never be used). Bongani is "BEST MATCH" although both had booked evenings, so the ranking looks arbitrary. Assign only sets the tech ("Technician assigned" toast): the job is ASSIGNED with no time, Lerato got a push "no time set", and the card stays in the Unscheduled panel (until the 30 s refresh) with another Suggest tech button. It then has to be dragged onto the row. A dispatcher on the phone cannot promise the customer a time from this dialog.
- Evidence: screenshots/dispatch-thandi/16-suggest-tech.jpg, screenshots/dispatch-thandi/17-after-assign-lerato.jpg
- Code pointer: not looked up

### THANDI-03: A tech's "quote requested from site" is only an unread alert; nothing in Quotes, Leads, Inbox, the job or the bell

- Severity: major
- Blocks first sale: yes (a quote request that nobody sees is lost revenue, and it happens in week one)
- Where: Lerato's phone > request a quote on J2; office side: bell, /inbox, /leads, /estimates, /bookings, job page
- Steps: 1. Lerato requests a quote on "Blocked drain - van der Merwe" (20:55). 2. As Thandi, load the app afterwards and open the bell, Inbox, Leads, Quotes, Bookings, and the J2 job page.
- Expected: a visible task for the office (quote to prepare), on the job and in a queue, and an unread bell item.
- Actual: the API stored a Notification "Quote requested from site: Blocked drain - van der Merwe: Customer wants the whole drain line from the kitc..." for Sipho, Thandi and Nomsa (unread, 20:55:14), but the bell says "No new notifications." on a fresh load (it only shows live socket events, as Monday also saw), Inbox is "No threads yet", Leads and Bookings are empty, Quotes still shows 3, and the J2 job page shows no marker. Unless someone had the page open at that exact second, the request is invisible. The home page "Today" tiles ("New bookings 0", "Waiting to assign 0") do not count it either.
- Evidence: screenshots/dispatch-thandi/57-bell-after-quote-request.jpg, screenshots/dispatch-thandi/39-inbox.jpg
- Code pointer: bell reads only socket events; see Monday's note in state/week.md

### THANDI-04: No warning for booking on a closed day, outside business hours or on a public holiday

- Severity: minor
- Blocks first sale: no
- Where: reschedule dialog (/jobs/<id>), board drag, board "Closed" label
- Steps: 1. Company hours Mon-Fri 07:30-17:00. 2. Reschedule J6 to Thu 24 Dec 04:00-05:00, then to Fri 25 Dec 10:00 (Christmas), also moved J1/J2/J3 to Saturday evening ("Closed" label on the board).
- Actual: all three saved with only the toast "Job re-assigned" (the tech also gets pushed). No confirm dialog. Fri 25 Dec is drawn as a normal open day in Week view (Sat/Sun show "closed"); there is no public holiday calendar. By contrast double-booking is caught well (see "What worked").
- Evidence: screenshots/dispatch-thandi/32-outside-hours.jpg, screenshots/dispatch-thandi/33-holiday.jpg, screenshots/dispatch-thandi/21-week-view-this-week.jpg

### THANDI-05: Customer-notice options are inconsistent and default to off; SMS goes to landlines

- Severity: minor
- Blocks first sale: no
- Where: dispatch board checkbox "Tell customers when I move a job", job page Reschedule / reassign dialog, bulk "Move N jobs to another day"
- Actual: (a) the board checkbox is unchecked by default and easy to miss; (b) the job-page dialog has "Let the customer know the time has changed", unchecked, and it only appears after the start time is edited; (c) bulk reschedule has no notice option at all; (d) Week-view drag keeps the same time of day, so "move Block B to Wed afternoon" needs the dialog; (e) the notice for the Body Corporate went by SMS to 031 555 0303, a landline, though the customer has an email address (NotificationLog says SENT; a real SMS to a landline fails); (f) NotificationLog.payload is empty for SMS rows, so the message text is only in the API dev log. The wording is good: "Mthembu Plumbing & Gas: your appointment for "Geyser service - Block B" has been moved to Thu, 24 Dec, 14:00. Please contact us if that time does not suit you."
- Evidence: screenshots/dispatch-thandi/23-j5-dragged-wed-notify.jpg, screenshots/dispatch-thandi/25-j5-dragged-back-thu-notify.jpg, screenshots/dispatch-thandi/31-clash-same-tech.jpg, screenshots/dispatch-thandi/52-bulk-reschedule.jpg

### THANDI-06: Jobs list search does not find a job by customer phone number

- Severity: minor
- Blocks first sale: no
- Where: /jobs search box "Search all jobs by title, customer, address or job #"
- Steps: 1. Type "071 555 0404" or "0715550404" (Ms Khumalo). 2. Type "Khumalo".
- Actual: the phone search returns 0 jobs; the name search returns 4. The top-bar search does find the customer by phone but then lists the customer only, not her jobs. When a customer phones in, the number is what the dispatcher has.
- Evidence: screenshots/dispatch-thandi/38-global-search-phone.jpg

### THANDI-07: Jobs CSV export is not office-friendly

- Severity: minor
- Blocks first sale: no
- Where: /jobs > Export
- Actual: downloads jobs.csv with a UTF-8 BOM (opens fine in Excel, accents correct). Columns: Job ID (36-char UUID), Title, Customer, Address, Status as codes (ON_SITE, CANCELED), Priority codes, Scheduled as date only (no time), Technician. No phone, no job type, no invoice amount. It exports all jobs regardless of the active filter or tab (10 rows with the "All" tab; not tested with a filter).
- Evidence: scratchpad copy only (dl/jobs.csv); screenshots/dispatch-thandi/37-export-click.jpg

### THANDI-08: With "Map & team" open the day board shows only about 3 hours; map starts on Johannesburg

- Severity: minor
- Blocks first sale: no
- Where: /schedule at 1440x900 with the Map & team and Unscheduled panels open (the panel state is remembered between visits)
- Actual: the board is squeezed to roughly 07:00-09:00 and needs horizontal scrolling; the map sits on Johannesburg ("No live technician positions yet") instead of the company's city. With panels closed the board is fine, and the 5-job Saturday looked clean. Week view at 1440 cuts off the Sunday column ("Sun 27 c...").
- Evidence: screenshots/dispatch-thandi/26-map-team.jpg, screenshots/dispatch-thandi/53-wed-board.jpg

### THANDI-09: Calendar tab uses US dates and half-hour axis; rest of the app uses SA format

- Severity: minor
- Blocks first sale: no
- Where: /schedule > Calendar
- Actual: header "Dec 14 – 20, 2026", columns "MON 12/14", time axis 06:30, 07:30, 08:30. Elsewhere dates read "Thu 24 Dec". 12/05 style dates are ambiguous in South Africa.
- Evidence: screenshots/dispatch-thandi/46-calendar-view.jpg

### THANDI-10: Emergency priority and status colours are not explained on the board

- Severity: minor
- Blocks first sale: no
- Where: /schedule Day and Week boards
- Actual: the emergency job is the same blue block as any other; the red EMERGENCY badge exists only in the Jobs list. Blocks change colour by status (blue assigned, amber on site, green completed, purple en route) with no legend. A cancelled job stays on the board as a greyed, locked block, which looks like a booking at a glance. The J4 crew job shows only on the "Crew bakkie" row, not on Bongani's or Lerato's own rows, so each looks free on Wed 23 Dec; the van conflict warning does catch it when booking.
- Evidence: screenshots/dispatch-thandi/18-emergency-dropped.jpg, screenshots/dispatch-thandi/59-thu-board-with-cancelled.jpg, screenshots/dispatch-thandi/21-week-view-this-week.jpg

### THANDI-11: Dispatcher sees cost and margin, can open invoices, company settings and reports; KPI page is blank

- Severity: minor
- Blocks first sale: no (owner decision)
- Where: /jobs/<id> Photos tab, /invoices, /settings/company, /reports, /kpi as Thandi (DISPATCHER)
- Actual: the job page shows "JOB COSTING 45.8% margin, Billed, Materials at cost, Labour, Gross profit" to the dispatcher. /invoices, /settings/company, /settings/price-book and /reports open (not in her sidebar, but reachable by URL). /kpi opens an empty "KPI Dashboard" with only console 403s ("You do not have permission"), no message on the page. If dispatchers are meant to be restricted, the UI should hide cost data and show an access message.
- Evidence: screenshots/dispatch-thandi/56-j1-photos.jpg, screenshots/dispatch-thandi/45-dispatcher-kpi.jpg

### THANDI-12: Small wording and result-message issues

- Severity: minor
- Blocks first sale: no
- Actual: (a) creating a job for Thu sends immediately "Reminder: your appointment is scheduled for Thu, 24 Dec, 11:00. Reply STOP to opt out." with no company name and labelled "Reminder" five days early; (b) bulk reschedule result "1 done, 1 couldn't be changed" does not say which job or why; (c) Quote list "Pipeline value (incl. VAT): R 16 611,75" adds the declined quote to the approved and sent ones (3 007,25 + 3 151,00 + 10 453,50); (d) the board and notification feed show "no time set" for an assigned-but-unscheduled job, which confuses the tech; (e) Quick Job placeholders are Gauteng ("14 Main Rd, Centurion, Gauteng, 0157") for a Durban firm.
- Evidence: screenshots/dispatch-thandi/61-bulk-move.jpg, screenshots/dispatch-thandi/40-estimates.jpg, screenshots/dispatch-thandi/11-quick-job-full.jpg

## Product notes (what a small SA plumbing firm would find confusing, missing or would not pay for)

- Emergency call-out speed: from the phone call to "Lerato is booked 20:30" took about 11 actions on three screens (Jobs > New job, type "Spice", pick customer, title, description, priority, Create; then board > Suggest tech > Assign; then drag the card onto her row). There is no "Emergency" button, the Suggest tech list never says who can be there soonest, and the free-slot search on the quick-job form skips today when the day is closed. About 90 seconds with practice; fine for a normal booking, slow for "water everywhere".
- Jobs have no human numbers; the dispatcher says "the Block B geyser service for Mr Pillay" or reads "#343e2cff". The jobs search does accept the hash. A job or quote number a customer can quote ("JOB-1042") is expected by tradespeople.
- The "Tell customers when I move a job" setting being a single checkbox on the board, plus a separate one in the dialog, will cause missed or double notifications; most firms want a company default (always tell, via email if the customer has one).
- Customer record is good: one timeline with quote sent/approved, jobs booked and started, and the PIRB CoC "Form submitted" entry, plus Jobs and Sites tabs and "Portal link". Missing: photos and documents (they live only on the job's Photos tab), and lifetime value shows R 0,00 until an invoice exists.
- Home ("Dispatch" in the sidebar) is a good start-of-day page: scheduled today, unassigned, ready to invoice, new bookings, each technician's progress and today's run. It updated correctly on a fresh load ("5 of 5 done", "Ready to invoice 4").
- Bulk "Move N jobs to another day" is a real time saver for rain days or a sick technician; add the notify option.
- Public holidays are not known to the system (Fri 25 Dec looks like a normal working day).
- Techs get a push for every move, including "no time set" and "Wed 14:00 then Thu 14:00" within 20 seconds; with many moves this is noisy.

## What worked well

- Drag and drop from the Unscheduled panel to a tech row (Day) or cell (Week) works with HTML5 drag, snaps to 15 minutes, toasts "Scheduled for Sat 19 Dec, 23:00", and the techs receive a push with the new time.
- Double-booking is caught for the same tech ("Bongani Zulu is already on Geyser service - Block B 14:00-16:00") and for the crew van (J5 onto Wed 10:00 gave "Crew bakkie (Bongani + Lerato) is already on Burst pipe in roof - Block A 08:00-12:00") with Cancel / Book anyway.
- Board quick view (click a block) shows customer, phone, address, assignee and window, with Suggest tech, Reassign / reschedule and Open job.
- Cancel dialog asks for a reason and has a "Tell the customer" switch; the customer SMS is polite ("has been cancelled. Please contact us if you would like to rebook."), the technician and crew are always told (ALERT notification), and the job stays in All and Canceled with status CANCELED.
- Jobs list: tabs with counts, technician and date filters, checkbox bulk bar (Assign, Reschedule, Mark complete, Cancel jobs), EMERGENCY badge, live status refresh on load, CSV export with BOM.
- Schedule changes made in one office session reach another open board within about half a second.
- Board range auto-extends to 24:00 when jobs run late; click on an empty lane opens Quick Job pre-filled with technician and time.

## Harness steps

- None (no DB writes). One re-login through the login form early on because the saved Thandi session went stale after a script ran without saving it (the QA lead already noted this in state/week.md). DB reads only (job status, NotificationLog, Notification).
- Created test jobs in the UI: the emergency job and "Replace shower mixer - Khumalo (cancel test)" (cancelled).

## Data created

- J8 emergency job fe4d706f-4f35-48df-9b8b-cea62e04b9eb "URGENT blocked kitchen drain (grease) - Spice Route Cafe", Spice Route Cafe, Lerato, Sat 19 Dec 20:30-21:30, completed by Lerato.
- Cancel-test job a10f241b-1059-4eef-8b6f-b8f6ba785dab (CANCELED, Khumalo, Thu 24 Dec 11:00).
- Final schedule: J1 Bongani Sat 19 Dec 21:00 (done), J7 geyser Bongani Sat 19 Dec 23:00 (done), J2 Lerato 21:30 (done), J3 Lerato 22:30 (done), J4 crew van Wed 23 Dec 08:00-12:00, J5 Block B Bongani Thu 24 Dec 14:00-16:00 (customer told by SMS), J6 Naidoo follow-up Bongani Thu 24 Dec 07:30-08:30 (customer told by SMS).
- HOLIDAY TEST 6d95975b (Monday's) remains CANCELED.
