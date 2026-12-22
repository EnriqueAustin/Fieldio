# Office (Nomsa Dlamini, OFFICE role) + Friday owner reports: findings

## Summary
Covered Thursday and Friday: ready-to-invoice queue, invoice lines and PDF, batch invoicing, sending, EFT payments (single and batch), part payment, overdue chase (Remind, aged debtors, dunning, statements), credit note, quote follow-up, owner reports (dashboard, KPI, job costing, timesheets, earnings), labour-hour correction, Sage exports and reconciliation. 18 issues: 0 blockers, 10 major, 8 minor. Three block the first sale (NOMSA-01 invoice and reminders silently not sent to phone-only customers, NOMSA-04 Remind is not a reminder, NOMSA-12 Reports job costing is wrong). Core money flow (invoice, send, receive, reconcile) is sound and the VAT arithmetic is correct. The weak points are customer communication for phone-only customers, and every owner-facing margin number except the job page.

## Issues

### NOMSA-01: "Send invoice" says "The customer has been notified" but sends nothing when the customer has no email address
- Severity: major
- Blocks first sale: yes
- Where: Invoice detail, Send button (INV-00003, Mr van der Merwe: phone 083 555 0202, no email)
- Steps: 1. Create invoice from the completed job. 2. Click Send. 3. Check NotificationLog.
- Expected: customer receives the invoice by SMS/WhatsApp (they have a phone number), or the UI refuses with "customer has no email".
- Actual: invoice flips to SENT and a toast says "Invoice sent. The customer has been notified." No NotificationLog row is written. The customer never gets a link. Same for Ms Khumalo (INV-00001), who also has no email. The WhatsApp invoice message is only sent when the customer has an email AND WhatsApp is on.
- Evidence: screenshots/office-nomsa/12-send-inv3-noemail.jpg
- Code pointer: apps/api/src/services/notifications/notification.service.ts:360 (case 'INVOICE_SENT' is wrapped in `if (customer.email && ...)`)

### NOMSA-02: Company email line overprints the "BILL TO" label on the invoice PDF
- Severity: minor
- Blocks first sale: no
- Where: Invoice PDF header (INV-00002.pdf)
- Steps: 1. Open any invoice. 2. Download PDF.
- Actual: the lines "VAT no", "031 555 0100", "office@..." run into the "BILL TO" label, which is printed over them and unreadable.
- Evidence: screenshots/office-nomsa/INV-00002.pdf (page 1 header)

### NOMSA-03: No payment receipt is ever sent to the customer when the office records a payment
- Severity: minor
- Blocks first sale: no
- Where: Record payment dialog
- Steps: 1. Record an EFT payment of R3,000 on INV-00002 (customer has an email). 2. Check NotificationLog.
- Actual: no row. 'PAYMENT_RECEIPT' exists as a type but nothing in the API dispatches it. Customer gets no "thanks, received R3,000, balance R8,488.50".
- Code pointer: apps/api/src/services/notifications/notification.service.ts:377 (handler exists, no caller)

### NOMSA-04: "Remind" on an overdue invoice re-sends the original "invoice sent" message, and says "Sent" even when nothing goes out
- Severity: major
- Blocks first sale: yes (chasing late payers is the main reason to buy; phone-only customers get nothing)
- Where: Invoices > Overdue (/invoices/overdue) > Remind; Aged debtors > Send reminders
- Steps: 1. INV-00006 (body corporate, 45 days overdue). 2. Click Remind. 3. Check NotificationLog.
- Expected: a reminder worded as overdue (days late, amount, how to pay).
- Actual: NotificationLog gets a second template `invoice_sent` row (same as the original invoice mail). The button shows "Sent". For customers with no email (van der Merwe, Khumalo, Spice Route) nothing is sent but the UI still says "Sent" (same cause as NOMSA-01).
- Evidence: screenshots/office-nomsa/31-remind-clicked.jpg
- Code pointer: apps/api/src/modules/invoices/invoices.service.ts:586 (sendReminder calls notifyCustomer 'INVOICE_SENT')

### NOMSA-05: Dunning (automatic reminders) is off, and an office user cannot see or switch it on; the page fails silently
- Severity: major
- Blocks first sale: no
- Where: /dunning (not in Nomsa's sidebar; reachable by URL)
- Steps: 1. As Nomsa open /dunning. 2. Click Seed default rules, then Run sweep now.
- Expected: either it works, or a message "only the owner can change this" / "dunning is switched off in Settings".
- Actual: both buttons return 403 ("You do not have permission to perform this action") and the page shows nothing: no toast, no error. Empty table says 'No rules yet - click "Seed default rules"', which just fails again. (Company setting modules.dunning defaults to false.)
- Evidence: screenshots/office-nomsa/30-dunning.jpg, 33-dunning-sweep.jpg

### NOMSA-06: Credit notes have no PDF, no detail page and cannot be sent; applying one to a paid invoice leaves the invoice untouched
- Severity: major
- Blocks first sale: no (workaround: tell the customer verbally / statement)
- Where: Credit Notes (/credit-notes), Invoice detail
- Steps: 1. From paid INV-00001 click Credit note, change line to R85 "Tap washer kit not used", Save draft, Issue, Apply. 2. Open INV-00001. 3. Look for a PDF / send option on the credit note.
- Expected: a SARS credit note document (PDF) the customer can receive; the credit visible on the invoice; a refund / credit-on-account path when the invoice is already paid.
- Actual: the list shows only number, customer, invoice, total (R 97.75 = R85 + 15% VAT), status and an Issue/Apply button: no PDF, no send, no detail view. After Apply, INV-00001 still shows PAID / balance R0,00 and does not mention CN-00001. The extra R97.75 is only visible as "Closing balance R -97.75" on the customer statement; the balance is clamped at zero in code. No way to record a refund.
- Evidence: screenshots/office-nomsa/20-cn-issued.jpg, 22-inv1-after-cn.jpg, 25-stmt-khumalo.jpg
- Code pointer: apps/api/src/modules/credit-notes/credit-notes.service.ts:129 (Math.max(0, balance - credit)); no PDF route in apps/api/src/routes/creditNotes.ts

### NOMSA-07: No per-customer payment terms and the invoice due date cannot be edited
- Severity: major
- Blocks first sale: no
- Where: Customer record, Invoice detail
- Steps: 1. Body corporate is meant to be on 30-day terms. 2. Create their invoice INV-00006.
- Actual: due date is the company default (14 days: 02 Jan 2027). The customer record has no terms field and the invoice page has no way to change issue or due date. To get a 45-days-overdue invoice I had to back-date it in the database (harness step).
- Evidence: screenshots/office-nomsa/27-j4-invoice.jpg

### NOMSA-08: Customer statement carries no company name, address, VAT or bank details, and is a browser print page
- Severity: major
- Blocks first sale: no
- Where: Statements > View / PDF
- Actual: opens an HTML page headed only "Statement of account" with the customer name; no supplier name/logo, no EFT details to pay into, no due dates or days overdue per invoice, amounts as "R 1115.50" and "R -97.75", dates as 2026/12/19. "PDF" means "Print / Save as PDF" from the browser. Period defaults to the 1st of the month to today; each statement is built by hand per customer.
- Evidence: screenshots/office-nomsa/25-stmt-khumalo.jpg, 34-stmt-bodycorp.jpg

### NOMSA-09: Quotes "Pipeline value" counts declined and approved quotes
- Severity: minor
- Blocks first sale: no
- Where: /estimates header
- Actual: pipeline R 16 611,75 = the three quotes added together (R3 007,25 sent + R3 151,00 DECLINED + R10 453,50 APPROVED). Only the sent quote is open.
- Evidence: screenshots/office-nomsa/38-quotes-index.jpg

### NOMSA-10: Overdue list shows the wrong link, vague age and unformatted amounts
- Severity: minor
- Blocks first sale: no
- Where: /invoices/overdue
- Actual: the INV-00006 number links to the job, not the invoice; age reads "2 months ago" for 45 days (aged debtors says "45 days late"); amounts show "R2093.00" (no space/comma) unlike the rest of the app.
- Evidence: screenshots/office-nomsa/28-overdue.jpg

### NOMSA-11: Archived customer still appears in customer list and every customer dropdown
- Severity: minor
- Blocks first sale: no
- Where: /customers (All), New credit note, Statements customer selects
- Actual: duplicate "Priya Naidoo" (status ARCHIVED) is listed next to the real Mrs Priya Naidoo, easy to pick the wrong one.
- Evidence: screenshots/office-nomsa/17-credit-note-new.jpg

### NOMSA-12: Reports > Job Costing shows 100% margins: ignores material cost and the corrected labour hours; contradicts the job page
- Severity: major
- Blocks first sale: yes (the owner would make pricing decisions from numbers that are wrong by a factor of 2)
- Where: Reports > Job Costing vs Job detail > Job costing card (same job)
- Steps: 1. Open J1 (Naidoo geyser, R9,990.00 ex VAT; materials at price-book cost R5,375). 2. Compare the job page card with Reports > Job Costing. 3. Correct Bongani's on-site entry on Labour Hours to 3h46m, reload both.
- Expected: one margin for the job.
- Actual: job page: margin 45.8% (profit R4,570.85); after the time correction 39.4%, labour 3.78 h = R680.10. Reports > Job Costing: costs R44.20, profit R9,945.80, margin 100%, hours 0.25h, unchanged after the correction. Total report: revenue R17,740, costs R263.05, margin 82%. The report counts only expenses and purchase orders as material cost (price-book cost prices are ignored) and takes labour from the job's actualStart/actualEnd, not the labour entries the office corrected.
- Evidence: screenshots/office-nomsa/54-jobcosting.jpg, 03-j1-job.jpg, 58-j1-costing-after.jpg
- Code pointer: apps/api/src/modules/analytics/analytics.service.ts:181-196

### NOMSA-13: Sage Job Costing CSV treats the selling price of materials as cost, so margin is nonsense
- Severity: major
- Blocks first sale: no
- Where: Reports > Sage Job Costing (CSV)
- Actual: J1 row: MaterialsCost 7910.00 (= sell price of the 6 material lines), LaborRevenue 2080.00, TotalRevenue 9990.00, Margin 2080.00. A third different margin for the same job (job page R4,570.85, Reports R9,945.80, CSV R2,080.00).
- Evidence: scratchpad export "Sage Job Costing.csv" (J1, J4 rows)

### NOMSA-14: The two-person (van) job J4 is missing from Timesheet and Tech Earnings, and only one crew member gets time
- Severity: major
- Blocks first sale: no
- Where: Reports > Timesheet, Tech Earnings, Job Costing; Labour Hours
- Steps: 1. J4 (crew bakkie, Bongani + Lerato, job has no single tech) is completed and invoiced R1,820.00 ex VAT.
- Actual: Timesheet report lists 5 jobs, not J4. Tech Earnings shows total revenue R15,920 (J4's R1,820 is credited to nobody). Job Costing shows tech "—" and labour cost R0,00 (job page costs it at R1,29). Labour Hours has J4 time only for Lerato (the one who pressed the status buttons); Bongani has no entry although he worked the job.
- Evidence: screenshots/office-nomsa/52-timesheet.jpg, 53-earnings.jpg, 55-labour-hours.jpg

### NOMSA-15: Owner dashboard cannot answer "how did we do this week" in a minute
- Severity: major
- Blocks first sale: no
- Where: Dashboard > Business, KPI dashboard, Reports
- Actual: Dashboard card "Revenue In Range" R 15 920,00 has no range shown (it is the last 30 days, ex VAT, invoiced) and carries a different total from Reports (R17,740: that one starts at the 1st of the month and includes the back-dated invoice). KPI dashboard has a 7-day picker and shows Revenue, Avg ticket, Close rate, Jobs done, AR. Nowhere shows cash collected (R7,766.50 this week: R1,115.50 + R3,000.00 + R3,151.00 + R500.00) or a trustworthy profit. "Technician Utilization 100%" while 0 techs are active has no explanation. No VAT-collected / VAT-payable figure for the VAT201.
- Evidence: screenshots/office-nomsa/50-owner-business.jpg, 60-kpi.jpg

### NOMSA-16: Dunning is off by default and buried; first message sent to a 45-day-late body corporate is the "Final notice"
- Severity: minor
- Blocks first sale: no
- Where: Settings > Company > modules list (bottom of the page), /dunning
- Steps: 1. As Sipho tick Dunning in Settings > Company, Save. 2. /dunning > Seed default rules, Run sweep now.
- Actual: toggle works; sweep reports "Sent 1 reminders across 1 overdue invoices" (grammar). It skipped the 3-day email and 7-day SMS rules and sent the 14-day WhatsApp "Final notice: invoice INV-00006 is 45 days overdue. <pay link>" (no company name, no amount) to 0315550303, a Durban landline. Rules list shows raw {{number}} placeholders and offers no edit. 
- Evidence: screenshots/office-nomsa/62-dunning-sweep-owner.jpg

### NOMSA-17: Sage Receipts loses the bank reference; Sage Customers includes archived customers
- Severity: minor
- Blocks first sale: no
- Where: Reports > Sage Receipts / Sage Customers
- Actual: receipts show Reference = invoice number although the office typed "FNB Zanele K 19Dec"; the archived duplicate "Priya Naidoo" is exported with Status ARCHIVED; the body corporate row shows AddressLine2 "Block B" (the invoice went to Block A). Invoice CSV columns (DocumentNumber, Date, DueDate, CustomerName, CustomerVatNumber, TaxType S, TaxRate, NetAmount, TaxAmount, GrossAmount) and the CREDIT_NOTE row with negative amounts look sensible. Reconciliation view works (5 "exported & clean"); a part payment or a dunning reminder after export flags the invoice as "changed since export".

### NOMSA-18: Office role is shown Team, Company and Price Book pages it cannot use
- Severity: minor
- Blocks first sale: no
- Where: /settings/users, /settings/company, /settings/price-book (hidden from Nomsa's sidebar, open by URL)
- Actual: Nomsa opens Team Members and the Add Member dialog offers the Admin role; submitting returns 403 "You do not have permission to perform this action" (server is correct, nothing was created). Price book shows cost price and margin columns to the office role; the job page shows her the job costing card (cost, margin) too.
- Evidence: screenshots/office-nomsa/68-nomsa-add-admin-result.jpg, 65-nomsa-pricebook.jpg

## Product notes
- Nomsa (OFFICE) has no Settings group in the sidebar, only My Account; Dunning and Statements-related options are invisible to her but reachable by URL.
- Deposits: the quote has no deposit, and the invoice is one per job (database unique on job), so a geyser job cannot take a 50% deposit and a balance invoice. Plumbers commonly ask for deposits on R10k jobs.
- Body corporate terms: the 30-day agreement lives in the customer's free-text Notes only; invoices still use the company default of 14 days and the invoice date and due date cannot be edited.
- Invoice send is one click with no preview of channel, recipient or text. Customers with a phone but no email (3 of our 5) get nothing and the office is told they were notified.
- Customer statements are not a document the firm could send as is (no letterhead, no bank details, browser print).
- There is no "Tax invoice" problem: the PDF has the SARS fields (supplier name, address, VAT number, invoice number, date, description, quantity, VAT amount, total). It does not print the customer's VAT number (none stored) and line items do not show VAT per line.
- Batch "Generate invoices" creates drafts with no confirmation count; each draft still has to be opened and sent one by one (no bulk send).
- Overdue and statements screens use "R 2093.00" while invoices use "R 2 093,00"; dates appear as 2026/12/19 on statements and 19 Dec 2026 elsewhere.
- Job costing on the job page is the one good number for the owner (cost prices vs billed vs tech time), so fix the Reports tab to match it.
- Paid invoices still offer Resend and Copy pay link.
- Quote follow-up: the only path for the open body corporate quote Q3 is the Send approval link button (re-sends; also mints a new portal token, the old one still works) and the owner-only Campaigns module (off by default) for automated unsold-quote follow-ups. The dashboard "Quotes waiting on a reply" card lists it, but there is no follow-up task or reminder date.
- Credit-note maths: R85 ex VAT became R97.75 incl VAT; the dialog has an editable VAT rate, a nice touch.

## What worked well
- Ready-to-invoice queue on the dashboard; Create invoice from a completed job is two clicks.
- Invoice lines carry the tech's added items at price-book sell prices (techs never saw prices); VAT 15% and totals correct on all six invoices (e.g. R9,990.00 + R1,498.50 = R11,488.50).
- Invoice PDF headed "Tax Invoice" with VAT number, registration number, issue and due date, EFT bank details and the invoice number as payment reference.
- Batch Generate invoices creates correct drafts; Record EFT batch matched INV-00005 by reference, listed unmatched lines honestly and recorded the payment.
- Manual EFT payments update status (PAID / PARTIAL) and balance instantly; customer page shows Outstanding R8,488.50 after the R3,000.00 part payment.
- Aged debtors puts the 45-day-late invoice in 31-60 days and the dashboard and invoice list totals agree (R13,134.50 = 8,488.50 + 2,553.00 + 2,093.00, drafts excluded; later R12,634.50 after the R500 part payment).
- Labour Hours: times are recorded automatically from job status, office can correct with a mandatory reason (audit trail) and an overlap check with a clear error; job page margin updates at once.
- Credit-note screen prefills the invoice lines and reason; the statement correctly shows the credit as -R97.75.
- Statement email, overdue Remind and dunning sweep all write NotificationLog rows; Sage invoice CSV has correct VAT per line and sensible columns; Sage reconciliation view is a useful idea.
- Server correctly refused the office user adding an Admin (403).

## Harness steps
- INV-00006 (body corporate, J4) back-dated in the database: createdAt 2026-10-05, dueDate 2026-11-04, to simulate a 30-day invoice 45 days overdue (UI cannot edit dates, NOMSA-07).
- Dunning module switched on in the UI by the owner (a setting, not a harness step).

## Data created
- INV-00001 Khumalo tap R1,115.50 (created+sent in the field before Nomsa started; paid in full by EFT, CN-00001 R97.75 applied)
- INV-00002 Naidoo geyser R11,488.50 id 0ff3616f-bfc4-4188-a72f-2dfb1a92bad9 (part paid R3,000.00, balance R8,488.50; customer link http://localhost:3020/pay/0f3c3ba79a0c2aa8a0b988f31e5ad5ae8d5bd1e6190a13a5)
- INV-00003 van der Merwe R2,553.00 (SENT, R500.00 part payment recorded as last step, balance R2,053.00)
- INV-00004 Khumalo geyser-test job R10,453.50 (DRAFT, left unsent)
- INV-00005 Spice Route R3,151.00 (PAID via EFT batch)
- INV-00006 body corporate (J4) R2,093.00 (OVERDUE 45 days, statement emailed, Remind pressed, dunning WhatsApp sent)
- CN-00001 Khumalo R97.75 (applied to INV-00001)
- Statements built for Khumalo and the body corporate (period 1 Oct / 1 Dec to 19 Dec)
- Bongani's J1 on-site entry corrected to 17:00-20:46 (reason recorded)
- Company setting: Dunning module ON; default dunning rules seeded
