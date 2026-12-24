# CoC register: plan

One searchable list of every certificate the company has issued, across all jobs.

## Who
The owner (`ADMIN`) and `OFFICE` only. Dispatchers and technicians keep what they have today: certificates on the job itself. Every query is limited to the signed-in user's company.

## What counts as a certificate
A submitted form whose template needs CoC permission (`requiresCoc`) or is a certificate record (`kind: "record"`). Both the template and the copy saved with the submission are checked, so editing a template later doesn't drop old certificates. Safety checklists and inspections stay out.

## API
- `GET /digital-forms/certificates`: one page, newest first. Filters: `q`, `type` (template), `technicianId`, `customer`, `address`, `from`, `to`, `status` (`VALID` or `VOID`), `page`, `limit` (up to 200).
  - `q` searches the certificate number, customer, address, technician, job title and form name.
  - Dates are days in the company's timezone, both ends included.
- `GET /digital-forms/certificates/filters`: the form types and technicians that appear in the register.
- The PDF comes from the existing `GET /digital-forms/submissions/:id/pdf`.

The list sends only what it shows. The answers on the form and signatures never leave the server here.

## Screen
`/coc-register`, in the menu below Digital Forms.
- A search box, with the other filters beside it (behind a Filters button on a phone).
- A table on a computer, cards on a phone: number, type, customer, address, technician, date, status, whether it was sent.
- Each row opens the PDF, downloads it, or goes to the job.
- Export writes every match, not only the page on screen, to a CSV file.

## Decisions
- "Date" is the day the certificate was submitted, the same date the PDF header shows.
- Voided certificates stay in the list, marked Void with the reason. A correction says that it replaces another.
- No database change is needed.

## Not included
Editing, voiding and sending stay on the job and the Digital Forms page. No expiry dates: these forms don't record one.
