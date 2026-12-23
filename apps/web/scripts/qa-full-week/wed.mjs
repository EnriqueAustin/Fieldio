// Wednesday 13 January 2027: customers answer their quotes, two emergencies land at 09:30, a technician is off sick,
// a stranger books online and the owner takes a call-out at 19:30. Starts from Monday's state, with or without Tuesday.
//   cd apps/web && QA_LANE=5 node scripts/qa-full-week/wed.mjs
import { chromium } from '@playwright/test';
import { LAPTOP, MONEY, PHONE, SMALL_PHONE, checker, device, openLane, settle, textOf } from './lib.mjs';

const lane = openLane();
const { check, finish } = checker('Wed');
const { companyId, people, customers, quotes, jobs } = lane.state;

const browser = await chromium.launch();
const pages = [];
const go = async (page, path) => {
    await page.goto(lane.web + path);
    await settle(page);
};
const shot = (page, name) => page.screenshot({ path: `${lane.shots}/wed-${name}.png` });
const dialog = (page) => page.getByRole('dialog');
const seen = (locator) => locator.locator('visible=true').first();
const idIn = (page, kind) => new RegExp(`${kind}/([0-9a-f-]{36})`).exec(page.url())?.[1];
const open = async (options) => {
    const page = await device(browser, lane, options);
    pages.push(page);
    return page;
};
const signIn = async (person, options) => {
    const page = await open(options);
    const { email, password, phone, pin } = people[person];
    await go(page, '/login');
    if (email) {
        await page.fill('#email', email);
        await page.fill('#password', password);
    } else {
        await page.getByRole('button', { name: 'Cellphone and PIN' }).click();
        await page.fill('#phone', phone);
        await page.fill('#pin', pin);
    }
    await page.click('button[type=submit]');
    await page.waitForURL((url) => url.pathname === '/');
    await settle(page);
    return page;
};
/** The condition, polled for up to `ms`. */
const soon = async (ask, ms = 3000) => {
    for (const end = Date.now() + ms; ; ) {
        const answer = await ask();
        if (answer || Date.now() > end) return answer;
        await new Promise((done) => setTimeout(done, 250));
    }
};

const row = (query) => lane.sql(query)[0];
const jobRow = (id) => row(`SELECT title, status, priority, "techId", "templateId", "scheduledStart", "scheduledEnd", EXTRACT(EPOCH FROM ("scheduledEnd" - "scheduledStart")) / 60 AS minutes FROM "Job" WHERE id = '${id}'`);
const quoteRow = (id) => row(`SELECT status, subtotal, tax, total, "jobId", "signerName" FROM "Estimate" WHERE id = '${id}'`);
const newestJob = (customerId) => row(`SELECT id FROM "Job" WHERE "companyId" = '${companyId}' AND "customerId" = '${customerId}' ORDER BY "createdAt" DESC LIMIT 1`).id;
const portalPath = (customerId) => `/portal/${row(`SELECT token FROM "CustomerPortalToken" WHERE "customerId" = '${customerId}' ORDER BY "createdAt" DESC LIMIT 1`).token}`;
/** Messages that reached this customer since a mark, by the end of the address. */
const mark = () => lane.now().then((now) => now.toISOString());
const reached = (customer, since) => {
    const { phone, email } = row(`SELECT phone, email FROM "Customer" WHERE id = '${customer}'`);
    const number = (phone ?? '').replace(/\D/g, '').slice(-9);
    return lane
        .messages(`"companyId" = '${companyId}' AND status = 'SENT' AND "createdAt" >= '${since}'`)
        .filter((m) => (number && m.toAddress.replace(/\D/g, '').endsWith(number)) || (email && m.toAddress === email));
};
const isTold = (customer, since, ms) => soon(() => reached(customer, since).length > 0, ms);

const showQuotes = async (page, path) => {
    await go(page, path);
    if (!(await page.getByText(/Quote Q-/).first().isVisible())) await page.getByRole('button', { name: /^(estimates|quotes)$/i }).click();
};
const draw = async (page) => {
    const pad = seen(page.locator('canvas'));
    await pad.scrollIntoViewIfNeeded();
    const { x, y } = await pad.boundingBox();
    await page.mouse.move(x + 30, y + 50);
    await page.mouse.down();
    for (let i = 1; i < 20; i++) await page.mouse.move(x + 30 + i * 9, y + 50 + (i % 2 ? 25 : -15));
    await page.mouse.up();
};

async function customersAnswerQuotes(priya) {
    const link = portalPath(customers.ebrahim.id);
    const [fatima, husband] = [await open(PHONE), await open(PHONE)];
    await showQuotes(fatima, link);
    check('Mrs Ebrahim sees R 11 241,25 on her phone', /R\s11\s241,25/.test(await textOf(fatima)));
    await showQuotes(husband, link);
    for (const page of [fatima, husband]) {
        await page.getByRole('button', { name: 'Approve quote' }).first().click();
        await draw(page);
    }
    const signedAt = await mark();
    await go(priya, '/');
    await fatima.getByRole('button', { name: 'Approve & sign' }).dblclick();
    await fatima.getByText(/You approved this quote/).waitFor();
    check('Priya hears about it without a refresh', await soon(() => priya.getByText(/approved quote Q-00001/).first().isVisible(), 5000));
    const quote = quoteRow(quotes.ebrahim);
    const made = lane.sql(`SELECT id FROM "Job" WHERE "companyId" = '${companyId}' AND "customerId" = '${customers.ebrahim.id}'`);
    check('A double tap signs once and makes one job', quote.status === 'APPROVED' && made.length === 1, { quote, made });
    check('The signed price is the quoted price', Number(quote.total) === 11241.25, quote);
    const lines = row(`SELECT count(*)::int AS lines, sum(total)::float AS total FROM "JobLineItem" WHERE "jobId" = '${quote.jobId}'`);
    check('The job has the job type, 7 lines and R9 775', jobRow(quote.jobId).templateId && lines.lines === 7 && lines.total === 9775, lines);
    await showQuotes(fatima, link);
    check('After a refresh the quote still shows as approved', /You approved this quote/.test(await textOf(fatima)));

    await husband.getByRole('button', { name: 'Approve & sign' }).click();
    const reply = await soon(async () => /(already|cannot be|no longer)[^\n]*/i.exec(await dialogOrPage(husband))?.[0]);
    await shot(husband, 'second-person');
    check('A second person is told it was already accepted', /already/i.test(reply ?? ''), `he reads "${reply}"`);
    check('Mrs Ebrahim gets a message confirming what she accepted', await isTold(customers.ebrahim.id, signedAt), 'no SMS, email or WhatsApp after signing');

    const trustee = await open(PHONE);
    await showQuotes(trustee, portalPath(customers.manor.id));
    await trustee.getByRole('button', { name: 'Approve quote' }).first().click();
    await draw(trustee);
    await trustee.getByRole('button', { name: 'Approve & sign' }).click();
    await trustee.getByText(/You approved this quote/).waitFor();
    check('The trustees accept R 10 539,73', Number(quoteRow(quotes.manor).total) === 10539.73, quoteRow(quotes.manor));
    return { ebrahimJob: quote.jobId, trustee };
}

const dialogOrPage = async (page) => ((await dialog(page).count()) ? dialog(page).first().innerText() : textOf(page));

async function trusteesChangeTheirMind(priya, trustee) {
    const box = dialog(priya);
    const newQuote = async (item) => {
        await go(priya, `/customers/${customers.manor.id}`);
        await priya.getByRole('button', { name: 'New quote' }).or(priya.getByRole('link', { name: 'New quote' })).first().click();
        await priya.getByPlaceholder('Search items…').fill(item);
        await box.locator('.divide-y button').filter({ hasText: item }).first().click();
        await priya.fill('#valid-until', '2027-02-10');
        await box.getByRole('button', { name: 'Create quote' }).click();
        await priya.waitForURL(/estimates\/[0-9a-f-]{36}/);
        await settle(priya);
        await send();
        return idIn(priya, 'estimates');
    };
    const send = async () => {
        await priya.getByRole('button', { name: 'Send approval link' }).click();
        await priya.getByText('Quote sent', { exact: true }).first().waitFor();
    };
    const link = portalPath(customers.manor.id);

    const declined = await newQuote('Double plug socket');
    await showQuotes(trustee, link);
    await trustee.getByRole('button', { name: 'Decline', exact: true }).first().click();
    await trustee.locator('textarea').first().fill('Too many. Please quote for two and we will accept.');
    await trustee.getByRole('button', { name: 'Decline quote' }).click();
    await soon(() => quoteRow(declined).status === 'DECLINED');
    await go(priya, `/estimates/${declined}`);
    await shot(priya, 'declined-quote');
    check("Priya can read the trustee's reason", /quote for two/.test(await textOf(priya)));
    const revise = await priya.getByRole('button', { name: /edit|revise|copy|duplicate/i }).count();
    check('Priya can change a declined quote and send it again', revise, 'no edit, revise or copy button: she types the whole quote again');

    const changed = await newQuote('Light switch');
    await showQuotes(trustee, link);
    await trustee.getByRole('button', { name: 'Approve quote' }).first().click();
    const shown = Number(quoteRow(changed).total);
    await priya.getByRole('button', { name: 'Edit lines' }).click();
    await box.waitFor();
    await priya.waitForTimeout(300);
    await box.locator('.grid-cols-12').first().locator('input').nth(2).fill('950');
    await box.getByRole('button', { name: 'Save quote' }).click();
    await box.waitFor({ state: 'hidden' });
    await settle(priya);
    await priya.reload();
    await settle(priya);
    await send();
    await draw(trustee);
    await trustee.getByRole('button', { name: 'Approve & sign' }).click();
    await trustee.waitForTimeout(1200);
    await shot(trustee, 'signed-old-price');
    const signed = quoteRow(changed);
    check('A signature only counts for the price on the screen', signed.status !== 'APPROVED' || Number(signed.total) === shown, `signed under R${shown}, stored as accepted at R${signed.total}`);
}

const dayTo = async (page, label) => {
    await page.getByText('Dispatch Center').waitFor();
    for (let i = 0; i < 10 && !(await page.getByText(label).first().isVisible()); i++) {
        await page.locator('button:has(svg.lucide-chevron-right)').last().click();
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(700);
};
const drag = async (page, from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(1200);
};
const hourAt = async (page, hour) => {
    const { x, width } = await page.getByText(hour, { exact: true }).first().boundingBox();
    return x + width / 2 + 3;
};

async function bookTheAcceptedQuote(priya, jobId) {
    const since = await mark();
    await go(priya, '/schedule');
    await dayTo(priya, 'Monday 18 Jan 2027');
    const card = await priya.locator('[data-draggable-job]').filter({ hasText: 'DB board replacement' }).first().boundingBox();
    const kagiso = await priya.getByText('Kagiso Molefe').first().boundingBox();
    await drag(priya, { x: card.x + 50, y: card.y + 12 }, { x: await hourAt(priya, '08:00'), y: kagiso.y + 10 });
    const job = jobRow(jobId);
    check("Dragging the job onto Kagiso's Monday books him", job.techId === people.kagiso.id && job.scheduledStart === '2027-01-18T06:00:00', job);
    check('A 6-hour job type takes 6 hours on the board', job.minutes === 360, `booked ${job.minutes} minutes`);
    check('Mrs Ebrahim is told when they are coming', await isTold(customers.ebrahim.id, since), 'booked, and no message to her');
}

async function emergencies(priya, kagiso, themba) {
    const pick = (hasText) => priya.locator('select').filter({ hasText });
    const starts = priya.locator('input[type=datetime-local]').nth(0);
    const since = await mark();
    await go(priya, '/jobs/quick');
    await priya.getByPlaceholder('Type a name, phone, or email…').fill('spar');
    await priya.getByRole('button', { name: /Greendale Spar/ }).first().click();
    const priority = pick('Emergency').last();
    await priority.selectOption('EMERGENCY');
    await pick('DB board replacement').selectOption({ label: 'Fault finding and repair (120 min)' });
    check('Choosing a job type keeps the priority Priya set', (await priority.inputValue()) === 'EMERGENCY', `Emergency became ${await priority.inputValue()}`);
    await priority.selectOption('EMERGENCY');
    const slots = priya.getByText(/Next free .*slots/);
    await slots.waitFor();
    const [, day, time] = /(\w+, \d+ \w+)\s+(\d\d:\d\d)/.exec(await slots.locator('xpath=..').innerText()) ?? [];
    await shot(priya, 'emergency-slots');
    check('An emergency is offered a slot within half an hour', /13 Jan/.test(day) && time <= '10:00', `first slot offered at 09:30 is ${day} ${time}, with two people free`);

    await pick('Unassigned').selectOption({ label: 'Themba Ndlovu' });
    await starts.fill('2027-01-13T09:45');
    await priya.getByRole('button', { name: 'Create Job' }).click();
    await priya.getByText(/already booked/).first().waitFor();
    const anyway = await priya.getByRole('button', { name: /anyway/i }).count();
    check('She can put an emergency over a booked job', anyway, '"already booked" and no way to book anyway from this form');

    await go(priya, '/jobs/quick');
    await priya.getByPlaceholder('Type a name, phone, or email…').fill('spar');
    await priya.getByRole('button', { name: /Greendale Spar/ }).first().click();
    await pick('DB board replacement').selectOption({ label: 'No power (emergency) (90 min)' });
    await priya.getByRole('button', { name: 'Create Job' }).click();
    await priya.waitForURL(/jobs\/[0-9a-f-]{36}/);
    const spar = idIn(priya, 'jobs');
    await go(priya, '/schedule');
    await seen(priya.getByRole('button', { name: 'Suggest tech' })).click();
    await dialog(priya).getByText('Kagiso Molefe').locator('xpath=ancestor::*[.//button][1]//button').click();
    await soon(() => jobRow(spar).status === 'ASSIGNED');
    check('A technician is on the emergency by 10:00', jobRow(spar).techId === people.kagiso.id && jobRow(spar).scheduledStart <= '2027-01-13T08:00:00', jobRow(spar));
    check("The emergency gets its job type's 90 minutes", jobRow(spar).minutes === 90, `booked ${jobRow(spar).minutes} minutes`);
    check("It shows on Kagiso's phone without a refresh", await soon(() => seen(kagiso.getByText('No power (emergency)')).isVisible(), 6000));
    check('The Spar is told a technician is booked', await isTold(customers.spar.id, since), 'no message until the technician taps Start route');

    const bumped = await mark();
    await go(priya, '/schedule');
    await priya.waitForTimeout(700);
    const lights = await priya.getByText('Replace lights, plugs or switches').first().boundingBox();
    const shift = (await hourAt(priya, '13:00')) - (await hourAt(priya, '10:00'));
    await drag(priya, { x: lights.x + 10, y: lights.y + 5 }, { x: lights.x + 10 + shift, y: lights.y + 5 });
    check("Themba's 10:00 lights job moves to 13:00 and stays 90 minutes", jobRow(jobs.thembaWed).scheduledStart === '2027-01-13T11:00:00' && jobRow(jobs.thembaWed).minutes === 90, jobRow(jobs.thembaWed));
    check('The body corporate is told the new time', await isTold(customers.manor.id, bumped));

    await go(priya, '/jobs/quick');
    for (const [hint, value] of [['Customer name', 'Sibusiso Zondi'], ['+27 82 123 4567', '0725550199'], ['14 Main Rd', '9 Boshoff Street'], ['Centurion', 'Pietermaritzburg']]) await priya.getByPlaceholder(hint, { exact: true }).fill(value);
    await pick('DB board replacement').selectOption({ label: 'No power (emergency) (90 min)' });
    await pick('Unassigned').selectOption({ label: 'Themba Ndlovu' });
    await starts.fill('2027-01-13T09:45');
    await priya.getByRole('button', { name: 'Create Job' }).dblclick();
    await priya.waitForURL(/jobs\/[0-9a-f-]{36}/);
    const callers = lane.sql(`SELECT id FROM "Customer" WHERE "companyId" = '${companyId}' AND name = 'Sibusiso Zondi'`);
    check('An unknown caller becomes one customer with one job in one step', callers.length === 1, callers);
    check('He gets a booking message', await isTold(callers[0].id, bumped));
    check("It shows on Themba's phone without a refresh", await soon(() => seen(themba.getByText('No power (emergency)')).isVisible(), 6000));
    return { spar, zondi: idIn(priya, 'jobs'), zondiCustomer: callers[0].id };
}

const makePortalLink = async (priya, customerId) => {
    await go(priya, `/customers/${customerId}`);
    await priya.getByRole('button', { name: 'Portal link' }).click();
    await priya.getByText(/\/portal\/[0-9a-f]+/).first().waitFor();
    return portalPath(customerId);
};

async function sparGetsPowerBack(priya, kagiso, spar) {
    const manager = await open(PHONE);
    const press = async (name) => {
        await seen(kagiso.getByRole('button', { name })).click();
        await kagiso.waitForTimeout(900);
    };
    const track = async () => {
        await go(manager, `/track/${row(`SELECT "customerTrackingToken" AS token FROM "Job" WHERE id = '${spar}'`).token}`);
        return textOf(manager);
    };
    const since = await mark();
    await seen(kagiso.getByText('No power (emergency)')).click();
    await press(/Start route/);
    const onTheWay = await track();
    await shot(manager, 'tracking');
    check('The Spar gets a message and a page that says Kagiso is on the way', /Kagiso is on the way/.test(onTheWay) && (await isTold(customers.spar.id, since)), onTheWay);
    check('The tracking page shows no surname, prices or cell number of the technician', !/Molefe/.test(onTheWay) && !MONEY.test(onTheWay), onTheWay);
    await press(/Arrive on site/);
    check('The tracking page says he has arrived', /has arrived/.test(await track()));
    for (const [search, item] of [['Call-out', /^Call-out fee/], ['Electrician, per hour', /^Electrician, per hour/]]) {
        await seen(kagiso.getByPlaceholder(/Search price book/)).fill(search);
        await press(item);
    }
    await seen(kagiso.getByText('Repair tested')).click();
    await kagiso.waitForTimeout(400);
    await seen(kagiso.getByRole('tab', { name: /Done/ })).click();
    await seen(kagiso.getByLabel('Customer name')).fill('Mr Naidoo');
    await draw(kagiso);
    await press('Save signature');
    await press('Complete job');
    check('Kagiso finishes the emergency', await soon(() => jobRow(spar).status === 'COMPLETED', 5000), jobRow(spar));
    check('The tracking page says the job is complete', /Job complete/.test(await track()));
    await go(manager, await makePortalLink(priya, customers.spar.id));
    await manager.getByText('No power (emergency)').first().locator('xpath=ancestor::*[.//button][1]//button').first().click();
    await manager.getByText('Work done').waitFor();
    const sheet = await textOf(manager);
    await shot(manager, 'portal-job');
    check('The Spar sees the work done and the job summary, without prices', /Call-out fee/.test(sheet) && /Job summary/.test(sheet) && !/725/.test(sheet), sheet.slice(0, 800));
}

async function twoPeopleOneJob(priya, zanele, { zondi, zondiCustomer }) {
    for (const page of [priya, zanele]) {
        await go(page, `/jobs/${zondi}`);
        await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
        await page.waitForTimeout(300);
    }
    const save = async (page, field, value) => {
        await page.fill(field, value);
        await dialog(page).getByRole('button', { name: 'Save changes' }).click();
        await dialog(page).waitFor({ state: 'hidden' });
    };
    await save(priya, '#job-description', 'Gate code 4412, dog in the yard');
    await save(zanele, '#job-title', 'No power, trips with the geyser');
    const { title, description } = row(`SELECT title, description FROM "Job" WHERE id = '${zondi}'`);
    check("Zanele changing the title keeps Priya's gate code", title.startsWith('No power, trips') && /4412/.test(description ?? ''), `description is now "${description ?? ''}"`);

    const cancelled = await mark();
    await go(priya, `/jobs/${zondi}`);
    await priya.getByRole('button', { name: 'Cancel job' }).click();
    await dialog(priya).locator('textarea, input[type=text], input:not([type])').first().fill('Power came back by itself');
    await dialog(priya).getByRole('button', { name: 'Cancel job' }).click();
    await soon(() => jobRow(zondi).status === 'CANCELED');
    check('He is told the visit is cancelled', await isTold(zondiCustomer, cancelled));
    await priya.waitForTimeout(500);
    const reopened = await mark();
    await priya.getByRole('button', { name: 'Reopen' }).click();
    await dialog(priya).locator('textarea').first().fill('He phoned back');
    await dialog(priya).getByRole('button', { name: /Reopen/ }).last().click();
    await soon(() => jobRow(zondi).status === 'ASSIGNED');
    check('He is told the visit is back on', await isTold(zondiCustomer, reopened), 'his last message says cancelled, but the job is back on for the same time');
}

async function thembaIsSick(priya, zanele) {
    await go(priya, '/settings/users');
    const refused = /isn't available for your role/.test(await textOf(priya));
    const reachable = refused ? 0 : await priya.getByRole('button', { name: /leave/i }).count();
    check('Priya can put a sick technician on leave', reachable, 'the leave button is on Settings > Team, which the office role cannot open');
    await go(zanele, '/settings/users');
    await zanele.getByRole('row', { name: /Themba/ }).getByRole('button', { name: 'Leave' }).click();
    await zanele.fill('#leave-reason', 'Off sick');
    await zanele.getByRole('button', { name: 'Book leave' }).click();
    const list = dialog(zanele).getByText('Reassign these jobs');
    check('She sees which of his jobs must move', await soon(() => list.isVisible()));
    await go(priya, `/jobs/${jobs.thembaWed}`);
    await priya.getByRole('button', { name: 'Reschedule / reassign' }).click();
    await priya.selectOption('#re-tech', { label: 'Zanele Khumalo' });
    await dialog(priya).getByRole('button', { name: 'Re-assign' }).click();
    check("Themba's 13:00 job goes to Zanele", await soon(() => jobRow(jobs.thembaWed).techId === people.zanele.id));
}

async function strangerBooksOnline(priya) {
    const visitor = await open(SMALL_PHONE);
    const fill = async (answers) => {
        for (const [name, value] of Object.entries(answers)) await visitor.locator(`form [name=${name}]`).fill(value);
    };
    const send = visitor.locator('button[type=submit]');
    const bookings = () => lane.sql(`SELECT name FROM "BookingRequest" WHERE "companyId" = '${companyId}'`);
    await go(priya, '/bookings');
    await go(visitor, `/book/${companyId}`);
    const days = await visitor.getByRole('listbox', { name: 'Day' }).innerText();
    check('Sunday is not offered online', /Sat/.test(days) && !/Sun/.test(days), days);
    await fill({ name: 'Thandeka Cele', phone: '12345', addressLine1: '31 Bird Sanctuary Road', city: 'Pietermaritzburg', serviceType: 'DB board trips', description: 'Trips every night when the geyser goes on' });
    await visitor.getByRole('option').filter({ hasText: '20 Jan' }).click();
    await visitor.getByRole('listbox', { name: 'Arrival window' }).getByRole('option').first().click();
    await send.click();
    check('A wrong phone number is explained', await visitor.getByText(/valid phone number/).isVisible());
    const since = await mark();
    await fill({ phone: '072 555 0161' });
    await send.dblclick();
    await visitor.getByText('Request received').waitFor();
    await shot(visitor, 'web-booking');
    check('A double tap sends one request', bookings().length === 1, bookings());
    check("The request shows in Priya's open inbox", await soon(() => priya.getByRole('button').filter({ hasText: 'Thandeka Cele' }).first().isVisible(), 4000), 'the page says "in real time", but she has to refresh');

    await go(visitor, `/book/${companyId}`);
    await fill({ name: 'Fatima Ebrahim', phone: '+27825550142', addressLine1: '22 Alexandra Road, Scottsville', city: 'Pietermaritzburg', description: 'Please add an outside plug near the braai' });
    await send.click();
    await visitor.getByText('Request received').waitFor();

    await go(priya, '/bookings');
    await priya.getByText('Thandeka Cele').first().click();
    await shot(priya, 'booking-inbox');
    const refuse = await priya.getByRole('button', { name: /^(reject|decline|contacted|mark)/i }).filter({ hasNotText: /\d$/ }).count();
    check('Priya can turn down a request or mark it as contacted', refuse, 'there are Contacted and Rejected filters, but no button sets them');
    for (const name of ['Thandeka Cele', 'Fatima Ebrahim']) {
        await go(priya, '/bookings');
        await priya.getByText(name).first().click();
        await priya.getByRole('button', { name: 'Convert to job' }).click();
        await soon(() => row(`SELECT status FROM "BookingRequest" WHERE "companyId" = '${companyId}' AND name = '${name}'`).status === 'CONVERTED');
    }
    const linked = Object.fromEntries(lane.sql(`SELECT name, "customerId" FROM "BookingRequest" WHERE "companyId" = '${companyId}'`).map((b) => [b.name, b]));
    const ebrahims = lane.sql(`SELECT id FROM "Customer" WHERE "companyId" = '${companyId}' AND name LIKE '%Ebrahim%'`).map((c) => c.id);
    check("Mrs Ebrahim's request does not make another customer", ebrahims.length <= 2 && ebrahims.includes(linked['Fatima Ebrahim'].customerId), linked);

    const cele = newestJob(linked['Thandeka Cele'].customerId);
    await priya.waitForTimeout(300);
    const booked = await mark();
    await go(priya, `/jobs/${cele}`);
    await priya.getByRole('button', { name: 'Reschedule / reassign' }).click();
    await priya.selectOption('#re-tech', { label: 'Kagiso Molefe' });
    await dialog(priya).getByRole('button', { name: 'Assign', exact: true }).click();
    await soon(() => jobRow(cele).status === 'ASSIGNED');
    check('She got "we have your request" by SMS', reached(linked['Thandeka Cele'].customerId, since).length > 0);
    check('She is told the visit is confirmed', await isTold(linked['Thandeka Cele'].customerId, booked), 'the page and SMS promise "will confirm the time with you shortly"; nothing is sent');
    return cele;
}

async function portalLinks(priya) {
    const botha = await open(PHONE);
    await go(botha, await makePortalLink(priya, customers.botha.id));
    const text = await textOf(botha);
    check('Mr Botha, who has no email, gets into the portal from a link', /Johan Botha/.test(text) && /Oribi Road/.test(text), text.slice(0, 300));
}

async function afterHours(zanele, phone) {
    const pick = (hasText) => zanele.locator('select').filter({ hasText });
    const since = await mark();
    await go(zanele, '/jobs/quick');
    await zanele.getByPlaceholder('Type a name, phone, or email…').fill('Botha');
    await zanele.getByRole('button', { name: /Botha/ }).first().click();
    await pick('DB board replacement').selectOption({ label: 'No power (emergency) (90 min)' });
    await pick('Unassigned').selectOption({ label: 'Zanele Khumalo' });
    await zanele.locator('input[type=datetime-local]').nth(0).fill('2027-01-13T19:45');
    await zanele.getByRole('button', { name: 'Create Job' }).click();
    await zanele.waitForURL(/jobs\/[0-9a-f-]{36}/);
    const id = idIn(zanele, 'jobs');
    check('A 19:45 visit is saved with a note about opening hours', await soon(() => zanele.getByText(/are your opening hours/).first().isVisible()));
    check('Mr Botha is told she is booked', await isTold(customers.botha.id, since));

    await phone.locator('button:has(svg.lucide-menu)').first().click();
    await seen(phone.getByText('Switch to field view')).click();
    await phone.waitForTimeout(1000);
    await settle(phone);
    const press = async (name) => {
        await seen(phone.getByRole('button', { name })).click();
        await phone.waitForTimeout(900);
    };
    await seen(phone.getByText('No power (emergency)')).click();
    await press(/Start route/);
    await press(/Arrive on site/);
    for (const [search, item] of [['After-hours', /After-hours call-out fee/], ['Electrician, per hour', /^Electrician, per hour/]]) {
        await seen(phone.getByPlaceholder(/Search price book/)).fill(search);
        await press(item);
    }
    await seen(phone.getByText('Repair tested')).click();
    await phone.waitForTimeout(400);
    await seen(phone.getByRole('tab', { name: /Done/ })).click();
    await seen(phone.getByLabel('Customer name')).fill('Johan Botha');
    await draw(phone);
    await press('Save signature');
    await press('Complete job');
    check('Zanele does the after-hours job herself', await soon(() => jobRow(id).status === 'COMPLETED', 5000), jobRow(id));
    return id;
}

try {
    await lane.setClock('2027-01-13T07:45');
    let priya = await signIn('priya', LAPTOP);
    const { ebrahimJob, trustee } = await customersAnswerQuotes(priya);
    await trusteesChangeTheirMind(priya, trustee);
    await bookTheAcceptedQuote(priya, ebrahimJob);

    await lane.setClock('2027-01-13T09:30');
    priya = await signIn('priya', LAPTOP);
    const zanele = await signIn('zanele', LAPTOP);
    const kagiso = await signIn('kagiso', PHONE);
    const themba = await signIn('themba', SMALL_PHONE);
    const calls = await emergencies(priya, kagiso, themba);
    await sparGetsPowerBack(priya, kagiso, calls.spar);
    await twoPeopleOneJob(priya, zanele, calls);
    await thembaIsSick(priya, zanele);
    const cele = await strangerBooksOnline(priya);
    await portalLinks(priya);

    const beforeReminder = await mark();
    await lane.setClock('2027-01-13T12:00');
    check('The body corporate (landline and email) gets its hour-before reminder', await isTold(customers.manor.id, beforeReminder), 'skipped: Not a mobile number, and nothing by email');

    await lane.setClock('2027-01-13T19:30');
    const botha = await afterHours(await signIn('zanele', LAPTOP), await signIn('zanele', PHONE));

    const billable = (jobId, customer) => {
        const lines = lane.sql(`SELECT name, quantity::float AS quantity, "unitPrice"::float AS "unitPrice", total::float AS total FROM "JobLineItem" WHERE "jobId" = '${jobId}'`);
        const subtotal = lines.reduce((sum, line) => sum + Math.round(line.total * 100), 0);
        const vat = Math.round(subtotal * 0.15);
        return { jobId, customerId: customers[customer].id, lines, subtotal: subtotal / 100, vat: vat / 100, total: (subtotal + vat) / 100 };
    };
    const invoiceable = [billable(calls.spar, 'spar'), billable(botha, 'botha')];
    check('Thursday can invoice the Spar R1 518.58 and Mr Botha R2 064.25', invoiceable.map((i) => i.total).join() === '1518.58,2064.25', invoiceable);
    lane.state.wednesday = {
        invoiceable,
        approvedWithoutJob: [quotes.manor],
        jobs: { ebrahim: ebrahimJob, spar: calls.spar, zondi: calls.zondi, cele, botha },
    };
    lane.save();
} catch (err) {
    check('Wednesday ran to the end', false, err.stack);
    for (const [i, page] of pages.entries()) await shot(page, `stopped-${i}`).catch(() => undefined);
} finally {
    const problems = pages.flatMap((page) => page.problems);
    check('No page crashed and no request failed on the server', problems.length === 0, problems);
    await browser.close();
    finish();
}
