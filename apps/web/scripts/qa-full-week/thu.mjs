// Thursday 14 January 2027: Priya invoices the finished jobs and takes the money.
// Works on its own seven jobs, so it runs after Monday alone or after the whole week so far.
import { SMALL_PHONE, LAPTOP, checker, openLane, textOf } from './lib.mjs';
import { HOUR, amount, cents, dayIn, doubleTap, drawSignature, flat, loseFirstReply, must, openDay, sum, workJob } from './week-end-lib.mjs';

const lane = openLane();
const { state, sql } = lane;
const { companyId, customers } = state;
const { check, finish } = checker('Thu');

if ((await lane.now()) < new Date('2027-01-14T08:00:00+02:00')) await lane.setClock('2027-01-14T08:00');
const day = await openDay(lane, 'thu');
const { apiFor, bookJob, go, idIn, item, main, shot, signIn, toast } = day;
const start = (await lane.now()).getTime();
const ago = (hours) => new Date(start - hours * HOUR);

const LUGS = { name: 'Cable lugs', quantity: 1.5, unitPrice: 33.33, type: 'MATERIAL' };
// Hours on site are counted back from now; money is worked out by hand: [ex VAT, VAT, total].
const PLAN = {
    ebrahim: { person: 'kagiso', customer: customers.ebrahim, title: 'Replace tripping breaker', from: 22, to: 20.5, days: 7, money: [1858, 278.7, 2136.7], lines: [item('Call-out fee'), item('Electrician, per hour', 1.5), item('Circuit breaker 20 A', 2)] },
    botha: { person: 'themba', customer: customers.botha, title: 'Two plugs and a light switch', from: 22, to: 20, days: 7, money: [2370.5, 355.58, 2726.08], lines: [item('Call-out fee'), item('Electrician, per hour', 2), item('Double plug socket', 2), item('Light switch')] },
    dube: { person: 'zanele', customer: customers.dube, title: 'Kitchen light not working', from: 22, to: 21, days: 7, money: [735, 110.25, 845.25], lines: [item('Electrician, per hour'), item('LED downlight')] },
    manorA: { person: 'kagiso', customer: customers.manor, propertyId: customers.manor.propertyIds[0], title: 'Passage lights Block A', from: 19.5, to: 17.5, days: 30, money: [2030, 304.5, 2334.5], lines: [item('Electrician, per hour', 2), item('LED downlight', 6)] },
    manorB: { person: 'themba', customer: customers.manor, propertyId: customers.manor.propertyIds[1], title: 'Gate motor supply', from: 19, to: 16.5, days: 30, money: [1887.5, 283.13, 2170.63], lines: [item('Electrician, per hour', 2.5), item('Cable 2.5 mm² twin and earth, per metre', 12.5)] },
    spar: { person: 'kagiso', customer: customers.spar, title: 'No power at tills', from: 17, to: 16.5, days: 7, money: [1917.5, 287.63, 2205.13], lines: [item('After-hours call-out fee'), item('Electrician, per hour', 0.5), item('Circuit breaker 60 A main switch'), LUGS, { ...LUGS, name: 'Heat shrink' }] },
};
const VOIDED = { person: 'kagiso', customer: customers.botha, title: 'Outside light by the gate', lines: [item('Call-out fee'), item('LED downlight')] };

const invoiceFor = (jobId) => sql(`SELECT id, "invoiceNumber" AS number, status, subtotal, tax, total, balance, items, "dueDate", "createdAt", "publicToken" FROM "Invoice" WHERE "jobId" = '${jobId}' ORDER BY "createdAt" DESC`)[0];
const balance = (id) => Number(sql(`SELECT balance FROM "Invoice" WHERE id = '${id}'`)[0].balance);
const paymentsOn = (id) => sql(`SELECT amount, status FROM "Payment" WHERE "invoiceId" = '${id}'`);

async function finishTheJobs() {
    const office = await apiFor('priya');
    const workers = { kagiso: await apiFor('kagiso'), themba: await apiFor('themba'), zanele: await apiFor('zanele') };
    const jobs = {};
    for (const [key, plan] of Object.entries({ ...PLAN, voided: { ...VOIDED, from: 1.5, to: 0.5 } })) {
        jobs[key] = await bookJob(office, { ...plan, createdAt: ago(23) });
        await workJob({ worker: workers[plan.person], jobId: jobs[key], arrive: ago(plan.from), done: ago(plan.to) });
    }
    for (const [key, plan] of Object.entries(PLAN)) {
        const clocked = sql(`SELECT "startTime" s, "endTime" e FROM "TimeEntry" WHERE "jobId" = '${jobs[key]}'`).reduce((ms, t) => ms + (new Date(t.e) - new Date(t.s)), 0);
        const expected = (plan.from - plan.to) * HOUR + HOUR / 3;
        if (Math.abs(clocked - expected) > 2000) check(`Hours on ${plan.title}`, false, { clocked, expected });
    }
    return jobs;
}

async function invoiceThem(page, jobs) {
    const box = page.getByRole('dialog');
    await go(page, '/invoices');
    await page.getByRole('button', { name: 'Generate invoices' }).click();
    for (const { title } of Object.values(PLAN)) await box.locator('label, li, div').filter({ hasText: title }).filter({ has: page.locator('input[type=checkbox]') }).last().locator('input[type=checkbox]').check();
    await shot(page, 'pick-jobs');
    await doubleTap(page, box.getByRole('button', { name: /^Invoice \d/ }));
    await page.waitForTimeout(1500);
    const invoices = Object.fromEntries(Object.keys(PLAN).map((key) => [key, invoiceFor(jobs[key])]));
    check('Six jobs give six draft invoices', Object.values(invoices).every((i) => i?.status === 'DRAFT'), invoices);
    const numbers = sql(`SELECT "invoiceNumber" n FROM "Invoice" WHERE "companyId" = '${companyId}'`).map((i) => Number(i.n.replace(/\D/g, ''))).sort((a, b) => a - b);
    check('Invoice numbers run on with no gaps or repeats', numbers.every((n, i) => n === numbers[0] + i), numbers);

    for (const [key, { money, days }] of Object.entries(PLAN)) {
        const { subtotal, tax, total, dueDate, createdAt } = invoices[key];
        if (key !== 'spar') check(`${key}: amounts are right to the cent`, [subtotal, tax, total].every((v, i) => cents(v) === cents(money[i])), [subtotal, tax, total]);
        const expected = new Date(new Date(`${dayIn(`${createdAt}Z`)}T12:00:00Z`).getTime() + days * 24 * HOUR);
        check(`${key}: due in ${days} days`, dayIn(`${dueDate}Z`) === dayIn(expected), dueDate);
    }
    const { spar } = invoices;
    check('The lines on an invoice add up to its subtotal', cents(sum(spar.items.map((i) => Number(i.total).toFixed(2)))) === cents(spar.subtotal), { lines: spar.items.map((i) => i.total), subtotal: spar.subtotal });

    await go(page, '/invoices');
    await page.waitForTimeout(500);
    const text = await main(page);
    const aged = /Nothing outstanding/.test(text) ? 0 : amount(/(R [\d ]+,\d\d)\s*\n?\s*outstanding/.exec(text)?.[1]);
    check('Draft invoices do not count as money outstanding', amount(/Outstanding:\s*(R [\d ,]+)/.exec(text)?.[1]) <= aged, `list says ${/Outstanding:.*/.exec(text)?.[0]}, aged debtors says R ${aged}`);
    await go(page, `/invoices/${spar.id}`);
    check('A draft does not offer to take a payment', (await page.getByRole('button', { name: 'Record payment' }).count()) === 0, 'it is offered, then refused');
    return Object.fromEntries(Object.entries(invoices).map(([key, i]) => [key, i.id]));
}

async function sendThem(page, invoices) {
    const says = {};
    for (const [key, id] of Object.entries(invoices)) {
        await go(page, `/invoices/${id}`);
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await page.locator('li[data-state=open]').first().waitFor();
        says[key] = await toast(page);
    }
    check('Email customers get it by email', ['ebrahim', 'manorA', 'manorB', 'spar'].every((k) => /Sent by email/i.test(says[k])), says);
    check('The customer with only a cellphone gets an SMS', /Sent by SMS/i.test(says.botha), says.botha);
    check('Priya is told the landline customer got nothing', /not sent/i.test(says.dube), says.dube);
}

async function customerPays(invoices) {
    const phone = await day.anyone(SMALL_PHONE);
    const [{ t }] = sql(`SELECT "publicToken" t FROM "Invoice" WHERE id = '${invoices.botha}'`);
    await go(phone, `/pay/${t}`);
    await shot(phone, 'pay-page', true);
    const seen = flat(await textOf(phone));
    const wanted = [/Tax Invoice/i, /Khumalo Electrical/, /4870212345/, /Mr Johan Botha/, /7 Oribi Road/, /R 355,58/, /R 2 726,08/, /62000012345/, /250655/, /Reference: INV-/];
    check('The pay page is a full tax invoice with bank details', wanted.every((w) => w.test(seen)), wanted.filter((w) => !w.test(seen)).map(String));
    check('With card payments off she is told to pay by EFT', /pay by EFT/i.test(seen) && !/pay (now|by card)/i.test(seen));
    check('The pay page fits a small phone', await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const pdf = await lane.api()('GET', `/public/payments/invoices/${t}/pdf`);
    check('She can download the PDF', pdf.status === 200 && pdf.buf.subarray(0, 4).toString() === '%PDF', pdf.status);
    return phone;
}

async function readBankLines(page, box, lines) {
    await go(page, '/invoices');
    await page.getByRole('button', { name: 'Record EFT batch' }).click();
    await box.locator('textarea').fill(lines);
    await box.getByRole('button', { name: /match/i }).first().click();
    await page.waitForTimeout(900);
    return flat(await box.innerText());
}

async function bankStatement(page, jobs, invoices) {
    const box = page.getByRole('dialog');
    const { number } = invoiceFor(jobs.spar);
    const ebrahim = invoiceFor(jobs.ebrahim).number;
    const fnb = await readBankLines(page, box, `2027/01/14, 2136.70, 50347.25, CAPITEC F EBRAHIM ${ebrahim}`);
    check('An FNB statement line reads the amount, not the running balance', /R 2 136,70 ·/.test(fnb), fnb.slice(-260));
    const typed = await readBankLines(page, box, `2027-01-14 DIGITAL PAYMENT ${ebrahim} 2,136.70`);
    check('An amount with a thousands separator is read in full', /R 2 136,70 ·/.test(typed), typed.slice(-260));

    await readBankLines(page, box, `2027-01-13,GREENDALE SPAR ${number},500.00`);
    await box.locator('input[type=checkbox]').first().check();
    const restore = await loseFirstReply(page, '**/payments/bulk-record');
    await box.getByRole('button', { name: /^Record \d+ payment/ }).click();
    await page.waitForTimeout(3500);
    await restore();
    const recorded = paymentsOn(invoices.spar).length;
    check('A lost reply does not record a part payment from the bank twice', recorded === 1, `${recorded} payments of R500`);
}

async function recordPayment(page, id, { value, method = 'EFT / Bank transfer', date, reference, tapTwice }) {
    await go(page, `/invoices/${id}`);
    await page.getByRole('button', { name: 'Record payment' }).click();
    if (value) await page.fill('#pay-amount', String(value));
    await page.selectOption('#pay-method', { label: method });
    if (date) await page.fill('#pay-date', date);
    if (reference) await page.fill('#pay-reference', reference);
    const save = page.getByRole('dialog').getByRole('button', { name: 'Record payment' });
    if (tapTwice) await doubleTap(page, save);
    else await save.click();
    await page.locator('li[data-state=open]').first().waitFor();
    await page.waitForTimeout(400);
}

async function takeMoney(page, invoices) {
    const yesterday = dayIn(start - 24 * HOUR);
    await recordPayment(page, invoices.ebrahim, { date: yesterday, reference: 'EBRAHIM', tapTwice: true });
    check('Tapping save twice records one payment', paymentsOn(invoices.ebrahim).length === 1 && balance(invoices.ebrahim) === 0, paymentsOn(invoices.ebrahim));
    await recordPayment(page, invoices.manorA, { date: yesterday, reference: 'MANOR JAN' });
    await recordPayment(page, invoices.manorB, { date: yesterday, reference: 'MANOR JAN' });
    check('One EFT for two invoices can be put on both', balance(invoices.manorA) === 0 && balance(invoices.manorB) === 0);

    await recordPayment(page, invoices.botha, { value: 1000, reference: 'BOTHA PART' });
    check('A part payment leaves the rest owing', balance(invoices.botha) === 1726.08, balance(invoices.botha));
    await recordPayment(page, invoices.botha, { value: 845.25, method: 'Cash', reference: 'DUBE' });
    await page.getByText('DUBE', { exact: false }).last().locator('xpath=ancestor::*[.//button[contains(., "Reverse")]][1]').getByRole('button', { name: 'Reverse' }).click();
    const box = page.getByRole('dialog');
    await box.locator('textarea, input').first().fill('Wrong invoice');
    await box.getByRole('button', { name: 'Reverse payment' }).click();
    await page.waitForTimeout(1200);
    check('A payment on the wrong invoice can be reversed', balance(invoices.botha) === 1726.08, balance(invoices.botha));

    await recordPayment(page, invoices.dube, { value: 850, method: 'Cash' });
    check('R4.75 too much is shown as an overpayment', /4,75/.test(await main(page)));
    await page.getByRole('button', { name: 'Refund', exact: true }).click();
    await page.fill('#refund-amount', '4.75');
    await page.fill('#refund-reason', 'Change');
    await box.getByRole('button', { name: 'Record refund' }).click();
    await page.waitForTimeout(1200);
    check('Gogo Dube gets her change and owes nothing', balance(invoices.dube) === 0 && !/due R|R 845,25 due/.test(await main(page)));
}

async function creditNote(page, phone, invoices) {
    const total = Number(sql(`SELECT total FROM "Invoice" WHERE id = '${invoices.spar}'`)[0].total);
    const credited = () => sql(`SELECT total, status FROM "CreditNote" WHERE "invoiceId" = '${invoices.spar}' ORDER BY "createdAt"`);
    const creditInFull = async () => {
        await go(page, `/credit-notes?fromInvoice=${invoices.spar}`);
        await page.getByRole('button', { name: 'Save draft' }).click();
        for (const step of ['Issue', 'Apply']) {
            const button = page.getByRole('button', { name: step, exact: true }).first();
            if (await button.waitFor({ timeout: 2500 }).then(() => true, () => false)) await button.click();
            await page.waitForTimeout(700);
        }
    };
    await creditInFull();
    check('A full credit note is for the same amount as the invoice', cents(credited()[0]?.total) === cents(total), { invoice: total, credit: credited()[0]?.total });
    await creditInFull();
    check('An invoice cannot be credited twice in full', credited().filter((c) => c.status === 'APPLIED').length === 1, credited());
    const [{ t }] = sql(`SELECT "publicToken" t FROM "Invoice" WHERE id = '${invoices.spar}'`);
    await go(phone, `/pay/${t}`);
    check('The customer sees the credit on the invoice page', /credit/i.test(flat(await textOf(phone))), 'total, payments and balance do not add up without it');
}

async function voidAndRedo(page, jobId) {
    const box = page.getByRole('dialog');
    await go(page, `/jobs/${jobId}`);
    await page.getByRole('tab', { name: /Line Items/ }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    await box.getByPlaceholder(/Search parts/).fill('Assistant');
    await box.getByRole('button', { name: /Assistant, per hour/ }).first().click();
    const field = (label) => box.locator(`div:has(> label:text-is("${label}")) input`).first();
    await field('Quantity').fill('2');
    await field('Unit Price (R)').fill('200');
    await page.keyboard.press('Tab');
    await shot(page, 'own-price');
    await box.getByRole('button', { name: 'Add line item' }).click();
    await page.waitForTimeout(1200);
    const [line] = sql(`SELECT quantity, "unitPrice" FROM "JobLineItem" WHERE "jobId" = '${jobId}' AND name LIKE 'Assistant%'`);
    check('A price Priya changes on a price book line is kept', Number(line?.unitPrice) === 200, line);
    const edits = await page.locator('main').getByRole('button', { name: /edit (line|item|quantity|price)|change (quantity|price)/i }).count();
    check('Priya can change a line without deleting it', edits > 0, 'only a delete button, visible on hover');

    const createInvoice = page.getByRole('button', { name: 'Create invoice' });
    await createInvoice.click();
    await page.waitForTimeout(1200);
    await go(page, `/invoices/${invoiceFor(jobId).id}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: 'Void' }).click();
    await box.locator('textarea, input').first().fill('Wrong price');
    await box.getByRole('button', { name: 'Void invoice' }).click();
    await page.waitForTimeout(1200);
    check('A sent invoice can be voided', invoiceFor(jobId).status === 'VOID');
    await go(page, `/jobs/${jobId}`);
    if (await createInvoice.count()) await createInvoice.click();
    await page.waitForTimeout(1200);
    await shot(page, 'after-void');
    check('The job of a voided invoice can be invoiced again', invoiceFor(jobId).status !== 'VOID', await toast(page));
}

async function acceptedQuote(page, phone) {
    const office = await apiFor('priya');
    const items = [
        { name: 'DB board 12-way', quantity: 1, unitPrice: 1145, type: 'MATERIAL' },
        { name: 'DB board replacement labour', quantity: 1, unitPrice: 3500, type: 'SERVICE' },
    ].map((i) => ({ ...i, total: i.quantity * i.unitPrice }));
    const { estimate } = must(await office('POST', '/finance/estimates', { customerId: customers.ebrahim.id, items, total: 4645 }), 'quote');
    await go(page, `/estimates/${estimate.id}`);
    await page.getByRole('button', { name: 'Send approval link' }).click();
    await page.getByText('Quote sent', { exact: true }).first().waitFor();
    await go(phone, (await textOf(page)).match(/\/portal\/[0-9a-f]+(\?quote=[0-9a-f-]+)?/)[0]);
    await phone.waitForTimeout(500);
    const approve = phone.getByRole('button', { name: 'Approve quote' });
    if (!(await approve.count())) await phone.getByRole('button', { name: /^(estimates|quotes)$/i }).click();
    const card = phone.locator('div').filter({ hasText: 'R 5 341,75' }).filter({ has: approve }).last();
    await card.getByRole('button', { name: 'Approve quote' }).click();
    await drawSignature(phone);
    await phone.getByRole('button', { name: 'Approve & sign' }).click();
    await phone.waitForTimeout(1500);
    const [{ status, jobId }] = sql(`SELECT status, "jobId" FROM "Estimate" WHERE id = '${estimate.id}'`);
    check('She signs the quote on her phone and it becomes a job', status === 'APPROVED' && jobId, { status, jobId });

    must(await office('POST', `/jobs/${jobId}/line-items`, item('Circuit breaker 20 A', 2)), 'extra breakers');
    await go(page, `/jobs/${jobId}`);
    await page.getByRole('button', { name: 'Mark complete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark complete' }).click();
    await page.getByRole('button', { name: 'Create invoice' }).click();
    await page.waitForTimeout(1200);
    const invoice = invoiceFor(jobId);
    check('The invoice is the quote plus the two extra breakers', cents(invoice.total) === cents(5617.75), invoice.total);
    await go(page, `/invoices/${invoice.id}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.waitForTimeout(1000);
    return invoice.id;
}

async function statement(page) {
    await go(page, '/statements');
    await page.locator('main select').first().selectOption({ label: 'Mr Johan Botha' });
    await page.getByRole('button', { name: 'Build statement' }).click();
    await page.waitForTimeout(1000);
    const [built] = sql(`SELECT "closingBalance" FROM "CustomerStatement" WHERE "customerId" = '${customers.botha.id}' ORDER BY "createdAt" DESC`);
    const owed = sum(sql(`SELECT i.balance FROM "Invoice" i JOIN "Job" j ON j.id = i."jobId" WHERE j."customerId" = '${customers.botha.id}' AND i.status NOT IN ('DRAFT', 'VOID')`).map((i) => i.balance));
    check('His statement closes on what he still owes', cents(built?.closingBalance) === cents(owed), { statement: built?.closingBalance, owed });
}

async function reminders(page, invoiceId) {
    const zanele = await signIn('zanele', LAPTOP);
    await go(zanele, '/dunning');
    const toggle = zanele.locator('main').getByRole('switch').first();
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
    await zanele.waitForTimeout(1000);
    const sent = () => sql(`SELECT channel, status FROM "DunningEvent" WHERE "invoiceId" = '${invoiceId}'`);
    // Test step: the invoice is made four days late in the database.
    sql(`UPDATE "Invoice" SET "dueDate" = '${ago(4 * 24 + 1).toISOString()}' WHERE id = '${invoiceId}'`);
    await lane.runSchedulers();
    check('A late payer gets one reminder', sent().length === 1 && sent()[0].status === 'SENT', sent());
    await recordPayment(page, invoiceId, { reference: 'BOTHA REST' });
    sql(`UPDATE "Invoice" SET "dueDate" = '${ago(9 * 24).toISOString()}', "dunningLastSentAt" = '${ago(6 * 24).toISOString()}' WHERE id = '${invoiceId}'`);
    await lane.runSchedulers();
    check('Reminders stop once he has paid', balance(invoiceId) === 0 && sent().length === 1, sent());
    await zanele.context().close();
}

try {
    const jobs = await finishTheJobs();
    const page = await signIn('priya', LAPTOP);
    await go(page, '/');
    await page.waitForTimeout(800);
    const queue = await main(page);
    check('Finished jobs are waiting under Ready to invoice', ['No power at tills', 'Kitchen light not working'].every((title) => queue.includes(title)));

    const invoices = await invoiceThem(page, jobs);
    await sendThem(page, invoices);
    const phone = await customerPays(invoices);
    await bankStatement(page, jobs, invoices);
    await takeMoney(page, invoices);
    await creditNote(page, phone, invoices);
    await statement(page);
    invoices.quote = await acceptedQuote(page, phone);
    await reminders(page, invoices.botha);
    await voidAndRedo(page, jobs.voided);
    check('No screen crashed or got a server error', day.problems().length === 0, day.problems());

    state.money = { jobs, invoices };
    lane.save();
} catch (error) {
    check('Thursday finished', false, error.message);
    await day.stopped();
} finally {
    await day.browser.close();
}
finish();
