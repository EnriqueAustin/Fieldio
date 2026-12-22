# monday-office findings

## Summary

Sipho (owner, laptop 1440x900) set up Mthembu Plumbing & Gas from an empty company: company details, hours, team of four, 10-item price book, PIRB CoC form, five customers (one with two sites), three quotes, customer-side open/approve/decline on a 390x844 phone, one converted job and six booked jobs. Everything the rest of the week needs now exists and all five logins work (see state/week.md).
Verdict: the office side is usable and looks professional, but the customer-facing quote step is broken (signature rejected, line items hidden), good/better/best quoting 404s, the quote-to-job path drops the job type so the CoC gate does not apply, and the office cannot add checklist items. Those four would hurt a first paying plumbing firm in week one.
Counts: 2 blocker, 7 major, 10 minor.

## Issues

### MONDAY-01: Customer cannot sign and approve a quote on the portal (signature always rejected)

- Severity: blocker
- Blocks first sale: yes
- Where: customer portal `/portal/<token>` > Estimates > Approve quote (phone)
- Steps: 1. Send a quote. 2. Open the SMS link on a phone. 3. Estimates tab > Approve quote. 4. Draw a signature (any stroke) > Approve & sign.
- Expected: quote becomes APPROVED, signature stored, office told.
- Actual: red text "Validation failed". `POST /public/portal/<token>/estimates` returns 400 `signatureUrl: String must contain at most 5000 character(s)`. The portal canvas is 800x240 and a PNG data URL is already 6,406 characters when blank, about 17,800 with one short stroke and 64,000 with a realistic signature, so every signature fails. Nothing can be approved by a customer from their phone.
- Workaround used: office "Approve" button on the quote (records only a typed signer name, no signature image). That created the job.
- Evidence: screenshots/monday-office/64-portal-naidoo-signed.jpg, screenshots/monday-office/65-portal-naidoo-after.jpg
- Code pointer: apps/api/src/modules/portal/portal.controller.ts:22 (`.max(5000)`), apps/web/src/app/portal/[token]/page.tsx:69 (`toDataURL("image/png")`)

### MONDAY-02: Customer portal quote shows only totals, no line items, no description, no options

- Severity: blocker
- Blocks first sale: yes
- Where: customer portal > Estimates tab
- Steps: 1. Open the quote link as the customer. 2. Estimates tab.
- Expected: the work and materials being quoted (geyser model, labour hours), the options if good/better/best, company name and terms.
- Actual: a card titled "Estimate #669ee571" with subtotal, VAT, total, valid-until and Approve/Decline. The customer is asked to sign R10 453.50 without seeing what it covers. The portal data type has no line items at all. The email body is only "Total: R... View estimate". Two quotes for one customer would be two indistinguishable cards (#uuid fragment).
- Evidence: screenshots/monday-office/62-portal-naidoo-estimates.jpg
- Code pointer: apps/web/src/app/portal/[token]/page.tsx:110 (estimate type has no items), :352-:420 (render)

### MONDAY-03: Good / Better / Best options panel cannot save or load (404)

- Severity: major
- Blocks first sale: no (workaround: three separate quotes)
- Where: `/estimates/<id>` > "Good · Better · Best Options" > Add Option > Save Option
- Steps: 1. Open any quote. 2. Add Option, fill a name and one line, Save Option.
- Expected: option saved and listed.
- Actual: nothing saved. `POST http://localhost:3021/estimates/<id>/options` returns 404 "Cannot POST". Every quote page load also logs a 404 for `GET /estimates/<id>/options`. The API routes live under `/finance/estimates/...`.
- Evidence: screenshots/monday-office/52-q1-option-saved.jpg (option form after failed save: panel still empty)
- Code pointer: apps/web/src/components/estimates/estimate-options-panel.tsx:52, :64, :75 (missing `/finance` prefix); routes at apps/api/src/routes/finance.ts:30-32
- Note: even when fixed, the customer portal has no way to show or pick an option (MONDAY-02), and option lines are free-typed, not picked from the price book.

### MONDAY-04: Job made from an accepted quote has no job type, so the CoC "required to complete" gate does not apply

- Severity: major
- Blocks first sale: yes (the PIRB CoC is the selling point for geyser jobs)
- Where: Quote approve > auto-created job; Jobs > Edit
- Steps: 1. Create a job type "Geyser replacement" (Job Templates). 2. Forms > PIRB CoC > Edit > "Required on which jobs?" > pick Geyser replacement (works, saved). 3. Approve the geyser quote. 4. Open the resulting job.
- Expected: the geyser job is gated by the CoC, or the office can set the job type.
- Actual: the job has `templateId = null` (checked in DB) and the Edit job dialog only has title, priority, description, note: there is no way to set a job type afterwards. A geyser job can be completed with no CoC unless it was created through Quick Job with the template selected. The job title is also auto-generated "Kwikot 150L 600kPa geyser (+4 more)".
- Workaround: create the job from Quick Job > "Use template". I made J7 that way for the gate test.
- Evidence: screenshots/monday-office/72-q1-approved.jpg, 74-j1-detail.jpg, 75-job-edit.jpg
- Code pointer: apps/api/src/modules/digital-forms/digital-forms.service.ts:~390 (`isRequiredForJob(t.schema, job?.templateId)`)

### MONDAY-05: Office cannot add job checklist items; no "required" checklist item; job types cannot hold a checklist

- Severity: major
- Blocks first sale: no
- Where: Jobs > job > Checklist tab; Job Templates > New template
- Steps: 1. Open a job > Checklist. 2. Look for a way to add "Isolate water and power". 3. Open Job Templates > New template.
- Expected: add checklist items (some required) on a job or on the job type, as the page subtitle says ("line items + checklist").
- Actual: Checklist tab only says "No tasks added." with no add control (items can only be added by a tech in the field console). The template dialog has name, duration, skills and line items only (`defaultChecklist: []` is hardcoded). No required flag exists. So the brief's "add checklist items to J1, at least one required" is not possible from the office; the Tuesday tech will find an empty checklist.
- Evidence: screenshots/monday-office/79-j1-checklist-tab.jpg, 25-jobtemplate-new.jpg
- Code pointer: apps/web/src/app/(dashboard)/jobs/[id]/page.tsx:1012; apps/web/src/app/(dashboard)/job-templates/page.tsx:28

### MONDAY-06: Office notification bell never shows stored notifications

- Severity: major
- Blocks first sale: no
- Where: top bar bell
- Steps: 1. Customer declines a quote on the portal while the owner is not on a page. 2. Owner signs in / opens the bell.
- Expected: "Quote declined" with customer and amount, unread badge.
- Actual: "No new notifications", no badge. The API did store three unread `Notification` rows ("Mr Johan van der Merwe declined quote #ec8914f9 (R 3151.00)" for Sipho, Thandi, Nomsa). The bell only lists live socket events received while a tab is open and never fetches history. The decline is visible only by opening Quotes (status DECLINED plus the reason on the quote) or by spotting the dashboard card.
- Evidence: screenshots/monday-office/66b-office-notifications.jpg, 68-q2-declined.jpg
- Code pointer: apps/web/src/components/notifications/notification-bell.tsx:18-39

### MONDAY-07: Quotes and jobs have no human-friendly numbers

- Severity: major
- Blocks first sale: no
- Where: Quotes list, quote page, jobs list, customer portal, SMS
- Actual: quotes are "#669ee571" and jobs "#f47afe8f" (first 8 characters of a UUID). Invoices do have a prefix (INV). A plumber on the phone to a customer ("quote number?") or a body corporate quoting a reference to its trustees has nothing readable.
- Evidence: screenshots/monday-office/47-quote-q1-created.jpg, 73-jobs-list.jpg

### MONDAY-08: No per-customer payment terms, customer type or contact person (body corporate with 30-day terms and managing agent)

- Severity: major
- Blocks first sale: no
- Where: Customers > New / Edit
- Actual: the form has name, email, phone, VAT number, billing address, status, notes. No residential/commercial type, no contact person (I put "Mr Pillay, managing agent" and "30-day terms" in Notes), no payment terms (only the company-wide "Payment Terms (days)" = 14 in Company settings). Invoices for a 30-day account customer will carry 14 days and go "overdue" early. The second site for the body corporate must be added later on the Sites tab (it works; Block B went into "Unit / complex").
- Evidence: screenshots/monday-office/36-bc-edit.jpg, 39-bc-two-sites.jpg

### MONDAY-09: Public holiday booking gives no warning; Fri 25 Dec looks like any workday

- Severity: minor
- Blocks first sale: no
- Steps: Quick Job > Khumalo > assign Lerato, Fri 25 Dec 09:00-11:00 > Create. Dispatch week view for 21-27 Dec.
- Actual: created with no warning or confirm (status ASSIGNED). The week header shows Sat as "closed" but Fri 25 Dec is a normal column. Cancelled afterwards (dialog asks a reason and "Tell the customer").
- Evidence: screenshots/monday-office/92-schedule-week-21dec.jpg, 87-cancel-dialog.jpg

### MONDAY-10: Customer SMS and email carry no company name; amount format is "ZAR 10453.50"

- Severity: minor
- Blocks first sale: no
- Where: NotificationLog / API dev stub for estimate_sent
- Actual: SMS: "Your estimate for ZAR 10453.50 is ready. Approve or decline here: http://.../portal/<64 hex>". It does not say who it is from. Landline numbers (031 555 0303) also receive an SMS. The email is "Estimate ready for review", "Total: R...". The link opens the customer portal summary (Jobs tab, three zero tiles) and the customer must tap Estimates. The log table does not keep the link (payload only has estimateId); I read it from the qa-api process log.
- Evidence: screenshots/monday-office/60-portal-naidoo-top.jpg

### MONDAY-11: No onboarding or getting-started checklist

- Severity: major
- Blocks first sale: no (for a hand-held first firm), yes for self-serve later
- Where: `/` after first sign-in
- Actual: empty "Good day, Sipho" board with zero counters. Nothing points at company details, team, price book or forms. Company settings JSON carries `onboardingComplete:false` but the web app never reads it. "Change password" exists under My Account (Current/New/Confirm; I did not use it) but nothing prompts the owner to replace the temporary password.
- Evidence: screenshots/monday-office/01-first-signin.jpg, 02-my-account.jpg

### MONDAY-12: Duplicate customer not detected; archived customer still listed and offered in pickers

- Severity: minor
- Where: Customers > New; Customers list; New quote customer picker
- Steps: create "Priya Naidoo", phone "0825550101", "14 Kensington Drive" while "Mrs Priya Naidoo, 082 555 0101, 14 Kensington Dr" exists.
- Actual: created without any warning. After archiving the duplicate (Edit > Status > Archived) it still appears in the default customer list and in the New quote picker. There is no delete or merge. Phone numbers are stored as typed (no +27 normalisation).
- Evidence: screenshots/monday-office/34-cust-dup-form.jpg, 43-quote-builder-empty.jpg (the picker shows "Priya Naidoo")

### MONDAY-13: Forms "Require" quick button makes the CoC mandatory on every job with no confirmation

- Severity: minor
- Where: Digital Forms > template card > "Require"
- Actual: one click sets "Required to complete" for all jobs (the card then shows "Un-require"). Scoping to job types is only in Edit ("Required on which jobs?", works, verified in DB). A plumber who clicks the obvious button blocks every non-geyser job from completing. The empty state tells you to add the plumbing CoC "from the library" but the library is only inside the Create Form Template dialog.
- Evidence: screenshots/monday-office/29-forms-require-click.jpg, 31-form-scoped.jpg

### MONDAY-14: Job template dialog is rough

- Severity: minor
- Where: Job Templates > New template
- Actual: the second field is an unlabeled "60" (minutes), "Skills (csv)", line item columns have no headers (name, qty, price) and the price field overflows the dialog edge; prices are typed by hand, not picked from the price book. Called "Job Templates" in the menu but "job types" in Forms.
- Evidence: screenshots/monday-office/26-jobtemplate-lineitem.jpg

### MONDAY-15: US-style dates and times

- Severity: minor
- Where: quote "Valid until" (mm/dd/yyyy), business hours (07:30 AM / 05:00 PM), customer portal "2027/01/15", portal amounts "R 10453.50" (no space or comma separators, whereas the office shows "R 10 453,50")
- Evidence: screenshots/monday-office/43-quote-builder-empty.jpg, 07-business-hours-saved.jpg, 62-portal-naidoo-estimates.jpg

### MONDAY-16: Dispatch week view details

- Severity: minor
- Where: Schedule > Week at 1440 wide
- Actual: the Sunday column is cut off; block titles are truncated and show no customer name; the crew job (J4) shows only on the "Crew bakkie" row, not on Bongani's or Lerato's rows (the booking conflict check does catch it: "Tech's van is already booked"); "Tell customers when I move a job" is a per-session checkbox, off by default.
- Evidence: screenshots/monday-office/92-schedule-week-21dec.jpg

### MONDAY-17: Price book wording and gaps

- Severity: minor
- Where: Settings > Price Book
- Actual: type is spelled "Labor" here but "Labour" in the job line-item dialog; no unit field (per hour, per metre, each), so "22mm copper pipe (per m)" has the unit in the name; labour with cost R0 shows 100% margin even though Bongani is R180/h (cost lives only in Team); Price Book is reachable from both the sidebar and Settings tabs.
- Evidence: screenshots/monday-office/19-pricebook-list.jpg

### MONDAY-18: Login page marketing copy

- Severity: minor
- Where: /accept-invite (and login): "Online payments via Stripe — get paid 3x faster" and "live GPS tracking" for a firm that will use PayFast and EFT and has no card gateway. The Company page also leaves "Card payments" ticked by default even with no gateway configured.
- Evidence: screenshots/monday-office/12-accept-invite.jpg, 03-company.jpg

### MONDAY-19: Console noise

- Severity: minor
- Where: first page load after a session restore logs `401 Unauthorized` once (token refresh). Every quote page load logs the 404 from MONDAY-03.

## Product notes (small SA plumbing firm)

- Setting up takes about 30 form fields across five screens and nothing tells you the order. A "Getting started" list (company, team, price book, first customer) would cut the first hour of confusion.
- Settings > Company is a long single page with Xero, WhatsApp, PayFast and 17 module toggles. A plumber wants name, VAT, bank, logo; the rest is noise on day one. Currency and Tax Rate are free-text/number boxes on the same page (currency "ZAR" displays correctly as "R" everywhere; VAT 15% is correct on all totals I checked).
- Team: two ways to add someone: email invite (people choose their own password) or "Set a password" (owner types a temporary one and tells them). With email off the invite link cannot be recovered or copied by the owner, so there is no way to hand it over by WhatsApp. A "Copy invite link" button would suit SA firms with poor email habits.
- Issue CoC is a tick-box on the Team row, easy to find. Cost per hour is saved as soon as you leave the field (no save button, no confirmation): confusing.
- "Job type" for the CoC rule is the Job Templates feature. A plumber would not guess that; the Forms edit dialog explains it well ("only 'Geyser replacement' needs the PIRB CoC") but you must first create the job type.
- Quotes: no deposit or payment-terms line, no notes/scope text, no exclusions, no site on the quote, no company logo or banking details on the customer view. For a R10k geyser job a plumber normally asks for a deposit; there is no field for it (the brief asked for a deposit on Q1).
- Quote line items are not editable in place on options (free text) and "Edit lines" has no description field for a customer-friendly wording.
- Approving on behalf of the customer is just a name; there is no "signed in person" capture.
- A two-person job needs a "van team". The firm runs two bakkies, one each, so Sipho had to invent a "Crew bakkie" containing both techs; the crew job then blocks both techs, which is right, but it shows on a separate row.
- Body corporate: two sites worked well once found (Sites & equipment tab), but account terms and a contact person are missing (MONDAY-08).
- Nice touches: Quick Job suggests "Next free 1h slots" with the tech name; conflicts are checked; price book supports CSV import and category markup rules; rand formatting "R 5 450,00" in the office.

## What worked well

- Company settings, logo upload (resized, shown), EFT bank details, VAT number and 14-day terms all saved and survived reload; business hours saved and reloaded.
- Team creation both ways; accept-invite page works end to end; all five users signed in (techs on phone profile); Issue CoC and cost per hour persist.
- Price book add/list with rand formatting and margin; quote totals correct (R10 453.50 = R9 090 + 15%); quote status, view tracking ("Viewed 5x") and decline reason ("Found a cheaper quote elsewhere") reach the office quote page.
- Declining a quote on the phone portal works.
- CoC job-type scoping is real and saved in the form template (`requiredForJobTemplateIds`).
- Quick Job: creates job in one step, offers site on file, template, tech or van, free slots; dispatch board week view shows the booked jobs in the right cells; van double-booking is caught; cancel asks a reason.
- Phone portal (390 wide) is readable with no horizontal scroll.

## Harness steps

1. Thandi's invite email (template `raw`) does not store the link and the token is hashed, so the invite link could not be read. I replaced the stored token hash for her open invite with the SHA-256 of a known test token (`UPDATE "PasswordResetToken" SET "tokenHash"=... WHERE "userId"=<thandi> AND "usedAt" IS NULL`) and then used the real `/accept-invite?token=...` page and set the shared test password in the UI. DB: fieldio_qa only.
2. Nomsa, Bongani and Lerato were created with the app's own "Set a password" option (no DB change).
3. Quote links read from the qa-api process log (`[SMS:DEV]` lines) because the NotificationLog payload does not hold the link.
4. Q1 approved from the office "Approve" button because the portal signature fails (MONDAY-01).
5. Created then cancelled "HOLIDAY TEST - delete me" (Fri 25 Dec) and attempted "CREW CONFLICT TEST" (rejected with 409, nothing created). Created "Priya Naidoo" duplicate and archived it.
6. Created job J7 from the Geyser replacement job type only to give the Tuesday tech a CoC-gated job.

## Data created

See `C:/Users/anton/AppData/Local/Temp/claude/s/339937740842/scratchpad/qa/state/week.md` for IDs and links. Summary:

- Users: sipho (ADMIN), thandi (DISPATCHER), nomsa (OFFICE), bongani (TECHNICIAN, CoC, R180/h), lerato (TECHNICIAN, R150/h).
- Customers: Naidoo, van der Merwe, Khumalo, Spice Route Cafe, Umhlanga Ridge Body Corporate (Block A, Block B), plus archived duplicate "Priya Naidoo".
- Quotes: Q1 669ee571... APPROVED (office), Q2 ec8914f9... DECLINED (customer), Q3 f3648f07... SENT.
- Jobs: J1 f47afe8f... (Bongani Tue 22 08:00-12:00), J2 f31c2917... (Lerato Tue 09:00-11:00), J3 feaa0418... (Lerato Tue 13:00-14:00), J4 fa0b60e2... (Crew bakkie Wed 23 08:00-12:00), J5 343e2cff... (Bongani Thu 24 10:00-12:00), J6 4ed73df6... (unscheduled), J7 bb5e3d7a... (job-type test, unscheduled), cancelled 6d95975b... (holiday test).
- Job type "Geyser replacement" (240 min, 5 line items); van "Crew bakkie (Bongani + Lerato)".
