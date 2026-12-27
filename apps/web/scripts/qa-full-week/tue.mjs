// Tuesday 12 January 2027: Kagiso, Themba (mostly without signal) and Zanele do the week's first jobs.
// Starts from Monday's state; leaves the finished jobs and their parts in lane.state.tuesday.
//   cd apps/web && QA_LANE=0 node scripts/qa-full-week/mon.mjs && QA_LANE=0 node scripts/qa-full-week/tue.mjs
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { LAPTOP, MONEY, PHONE, SMALL_PHONE, checker, device, openLane, settle, textOf } from './lib.mjs';

const lane = openLane();
const { check, finish } = checker('Tue');
const { companyId, people, customers, jobs } = lane.state;
const DAY = '2027-01-12T';
const MONEY_FIELD = /price|cost|subtotal|balance|margin|amount/i;

const browser = await chromium.launch();
const go = async (page, path) => {
    await page.goto(lane.web + path);
    await settle(page);
};
const shot = (page, name) => page.screenshot({ path: `${lane.shots}/tue-${name}.png` });
const seen = (locator) => locator.filter({ visible: true }).first();
const button = (page, name) => seen(page.getByRole('button', { name }));
const pause = (page, ms = 700) => page.waitForTimeout(ms);

const until = async (test, seconds = 20) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await test()) return true;
        await new Promise((r) => setTimeout(r, 500));
    }
    return false;
};

/** A phone whose own clock can move while it is open, also without signal. */
async function phone(options) {
    const page = await device(browser, lane, options);
    await page.context().addInitScript(() => {
        const Fake = window.Date;
        const shift = () => Number(localStorage.getItem('qaShift') || 0);
        window.Date = new Proxy(Fake, {
            construct: (t, args) => (args.length ? Reflect.construct(t, args) : new t(t.now() + shift())),
            apply: () => new Fake(Fake.now() + shift()).toString(),
            get: (t, k) => (k === 'now' ? () => t.now() + shift() : Reflect.get(t, k)),
        });
    });
    return page;
}

const moveClock = (page, local) =>
    page.evaluate((to) => localStorage.setItem('qaShift', String(Number(localStorage.getItem('qaShift') || 0) + to - Date.now())), Date.parse(`${local}:00+02:00`));

/** Everyone's clock: the server's and the given phones'. */
async function at(local, ...pages) {
    await lane.setClock(local);
    for (const page of pages) await moveClock(page, local);
}

async function signIn(person, options) {
    const page = await phone(options);
    const { email, password, phone: number, pin } = people[person];
    await go(page, '/login');
    await button(page, email ? 'Email' : 'Cellphone and PIN').click();
    await page.fill(email ? '#email' : '#phone', email ?? number);
    await page.fill(email ? '#password' : '#pin', password ?? pin);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => u.pathname === '/home');
    await settle(page);
    return page;
}

/** Test step: extra work is booked through the API, not typed in by the office. */
async function book(title, start, end) {
    const office = await lane.signIn(people.priya);
    const iso = (time) => new Date(`${DAY}${time}:00+02:00`).toISOString();
    const res = await office('POST', '/jobs/quick', {
        title,
        customerName: 'Mr Johan Botha',
        existingCustomerId: customers.botha.id,
        existingPropertyId: customers.botha.propertyId,
        techId: people.themba.id,
        scheduledStart: iso(start),
        scheduledEnd: iso(end),
    });
    if (!res.ok) throw new Error(`booking ${title}: ${JSON.stringify(res.body)}`);
    return res.body.data.job?.id ?? res.body.data.id;
}

const local = (iso) => iso && new Date(`${iso}Z`).toLocaleTimeString('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' });

/** What the office's database holds for a job, with South African times. */
function onRecord(id) {
    const count = (table) => lane.sql(`SELECT count(*)::int AS n FROM "${table}" WHERE "jobId" = '${id}'`)[0].n;
    const job = lane.sql(`SELECT status FROM "Job" WHERE id = '${id}'`)[0];
    return {
        status: job.status,
        hours: lane
            .sql(`SELECT type, "startTime", "endTime" FROM "TimeEntry" WHERE "jobId" = '${id}' ORDER BY "startTime"`)
            .map((e) => `${e.type} ${local(e.startTime)}-${local(e.endTime) ?? 'running'}`)
            .join(', '),
        parts: lane.sql(`SELECT name, quantity::float AS quantity FROM "JobLineItem" WHERE "jobId" = '${id}' ORDER BY name`),
        photos: lane.sql(`SELECT count(*)::int AS n FROM "JobPhoto" WHERE "jobId" = '${id}' AND caption IS NULL`)[0].n,
        signatures: count('JobSignature'),
        notes: lane.sql(`SELECT count(*)::int AS n FROM "AuditLog" WHERE "entityId" = '${id}' AND action = 'JOB_NOTE_ADDED' AND metadata->>'kind' = 'internal_note'`)[0].n,
    };
}
const statusIs = (id, status) => until(() => onRecord(id).status === status);
const notices = (person, since) =>
    lane.sql(`SELECT title, message FROM "Notification" WHERE "companyId" = '${companyId}' AND "userId" = '${people[person].id}' AND "createdAt" > '${since}'`);

async function picture(label, width, height) {
    const noise = { width: width / 4, height: height / 4, channels: 3, background: '#777', noise: { type: 'gaussian', mean: 120, sigma: 40 } };
    const text = `<svg width="${width}" height="${height}"><text x="100" y="${height / 2}" font-size="${height / 8}">${label}</text></svg>`;
    const buffer = await sharp({ create: noise }).resize(width, height).composite([{ input: Buffer.from(text) }]).jpeg({ quality: 95 }).toBuffer();
    return { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer };
}

async function tab(page, name) {
    await seen(page.getByRole('tab', { name })).click();
    await pause(page, 300);
}
async function openJob(page, title) {
    if (await button(page, 'All jobs').count()) await button(page, 'All jobs').click();
    await pause(page);
    await seen(page.getByText(title)).click();
    await pause(page);
}
async function draw(page, scope = page) {
    const canvas = scope.locator('canvas').filter({ visible: true }).last();
    await canvas.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await pause(page, 400);
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i < 8; i++) await page.mouse.move(box.x + 30 + i * 25, box.y + box.height / 2 + (i % 2 ? -25 : 25));
    await page.mouse.up();
}
async function customerSigns(page, name) {
    await tab(page, 'Done');
    await page.fill('#signer-name', name);
    await draw(page);
    await button(page, 'Save signature').click();
    await pause(page);
}
async function tickChecklist(page) {
    const boxes = page.getByRole('checkbox').filter({ visible: true });
    for (let i = 0; i < (await boxes.count()); i++) if ((await boxes.nth(i).getAttribute('aria-checked')) === 'false') await boxes.nth(i).click();
}
async function addPart(page, name) {
    await seen(page.getByPlaceholder(/Search price book/)).fill(name);
    await pause(page, 400);
    await seen(page.locator('.divide-y button').filter({ hasText: name })).click();
    await pause(page);
}
async function addTypedPart(page, name) {
    await seen(page.locator('input[placeholder=Name]')).fill(name);
    await button(page, 'Add line item').click();
    await pause(page);
}
async function addPhoto(page, tag, file) {
    await seen(page.getByRole('radio', { name: tag })).click();
    await page.locator('input[type=file][capture]').first().setInputFiles(file);
    await pause(page, 2000);
}
async function addNote(page, text) {
    await seen(page.getByPlaceholder(/Add arrival notes/)).fill(text);
    await button(page, 'Save note').click();
    await pause(page, 400);
}
const viewSwitch = async (page, to) => {
    await seen(page.locator('button:has(svg.lucide-menu)')).click();
    await pause(page, 400);
    await page.getByRole('button', { name: `Switch to ${to} view` }).filter({ visible: true }).last().click();
};

/** Money anywhere a technician's phone could show or keep it. */
function watchMoney(page) {
    const found = new Set();
    const scan = (value, path) => {
        if (!value || typeof value !== 'object') return;
        for (const [key, inner] of Object.entries(value)) {
            if (MONEY_FIELD.test(key) && Number(inner) > 0) found.add(`${path} ${key}`);
            scan(inner, path);
        }
    };
    page.on('response', async (res) => {
        if (!res.url().startsWith(lane.api)) return;
        const body = await res.json().catch(() => null);
        scan(body, new URL(res.url()).pathname.replace(/[0-9a-f-]{36}/g, ':id'));
    });
    return async () => {
        const saved = await page.evaluate(async () => {
            const wait = (req) => new Promise((ok, no) => ((req.onsuccess = () => ok(req.result)), (req.onerror = no)));
            const all = [];
            for (const { name } of await indexedDB.databases()) {
                const db = await wait(indexedDB.open(name));
                for (const store of db.objectStoreNames) all.push(...(await wait(db.transaction(store).objectStore(store).getAll())));
                db.close();
            }
            return all.map((v) => (typeof v === 'string' ? v : JSON.stringify(v)));
        });
        for (const text of saved) {
            try {
                scan(JSON.parse(text), 'saved on phone');
            } catch {
                if (/"unitPrice":"?[1-9]/.test(text)) found.add('saved on phone unitPrice');
            }
        }
        const screen = (await textOf(page)).match(MONEY)?.[0];
        if (screen) found.add(`screen ${screen}`);
        return [...found];
    };
}

const cocSheet = (page) => page.locator('div.fixed.inset-0').filter({ has: page.getByRole('button', { name: /Submit form|Submitting/ }) });
async function openCoc(page) {
    await button(page, /Electrical CoC record/).click();
    await pause(page);
}
async function fillCoc(page) {
    const sheet = cocSheet(page);
    const field = (label) =>
        sheet.locator(`xpath=.//div[contains(@class,"mb-1.5")][span[starts-with(normalize-space(),"${label}")]]/following-sibling::*[1]`).first();
    const fill = (label, value) => field(label).fill(value);
    const mark = (label, value) => field(label).getByRole('radio', { name: value, exact: true }).click();
    for (const [label, value] of [
        ['Reason for certificate', 'Addition / alteration'],
        ['Type of installation', 'Commercial'],
        ['Supply', 'Three phase'],
        ['Registration category', 'Installation Electrician'],
    ]) await field(label).selectOption(value);
    for (const [label, value] of [
        ['Official CoC serial number', 'COC-KZN-2027-00417'],
        ['Erf / stand number', 'Erf 1184 Pietermaritzburg'],
        ['Description of the installation', 'New 20 A socket circuit from the Block A board to the laundry, six double sockets.'],
        ['Registered person name', 'Kagiso Molefe'],
        ['Registration number', 'IE 44817'],
        ['DB board location', 'Block A, ground floor passage'],
        ['Main switch rating', '-100'],
        ['Earth leakage rated trip current', '30'],
        ['Supply voltage', '231'],
        ['Earth leakage unit trip time', '26'],
        ['Earth leakage unit trip current', '21'],
        ['Earth electrode resistance', '4,8'],
        ['Remarks', 'None'],
        ['Date of test', '2027-02-12'],
    ]) await fill(label, value);
    for (const label of ['Circuits correctly labelled', 'Board, cover and enclosure', 'Earth leakage unit trips', 'Earth electrode / spike', 'Main equipotential', 'Polarity correct']) await mark(label, 'Pass');
    const row = sheet.locator('div.rounded-xl.border.p-3').filter({ hasText: 'Row 1' });
    for (const [label, value] of [
        ['Circuit', 'L1'],
        ['Description', 'Laundry sockets'],
        ['Protective device', '20'],
        ['Insulation resistance', '999'],
        ['Earth continuity', '0,42'],
        ['Earth loop impedance', '0,81'],
        ['RCD trip time', '26'],
        ['RCD trip current', '21'],
    ]) await row.locator(`xpath=.//span[starts-with(normalize-space(),"${label}")]/following-sibling::input`).fill(value);
    await row.getByRole('radio', { name: 'Pass', exact: true }).click();
    for (const i of [0, 1]) await sheet.locator('input[type=file]').nth(i).setInputFiles(await picture('DB', 1200, 900));
    await sheet.getByRole('button', { name: /I confirm the declaration/ }).click();
    await draw(page, sheet);
    return { fill, submit: () => sheet.getByRole('button', { name: 'Submit form' }).click() };
}

async function kagisoAtTheBodyCorporate() {
    const id = jobs.kagisoTue;
    await lane.setClock(`${DAY}07:30`);
    const page = await signIn('kagiso', PHONE);
    const money = watchMoney(page);
    await seen(page.getByText('Open job')).click();
    await button(page, 'Start route').click();
    await statusIs(id, 'EN_ROUTE');
    await at(`${DAY}08:05`, page);
    await button(page, 'Arrive on site').dblclick();
    await statusIs(id, 'ON_SITE');
    await tickChecklist(page);

    await openCoc(page);
    const serial = cocSheet(page).locator('input[type=text]').first();
    await serial.fill('COC-KZN-2027-00417');
    await pause(page);
    await page.reload();
    await settle(page);
    await seen(page.getByText('Open job')).click();
    await openCoc(page);
    check('A half-filled CoC survives a page refresh', (await serial.inputValue()) === 'COC-KZN-2027-00417', 'everything typed is gone');
    await button(page, 'Submit form').click();
    await pause(page);
    const forms = () => lane.sql(`SELECT data->>'test_date' AS date FROM "DigitalFormSubmission" WHERE "jobId" = '${id}'`);
    check('An empty CoC is refused', forms().length === 0);
    await cocSheet(page).getByRole('button', { name: 'Back' }).first().click();
    await pause(page);

    for (const part of ['Double plug socket', 'Cable 2.5', 'Electrician']) await addPart(page, part);
    for (let i = 0; i < 5; i++) await button(page, /One more Double plug/).click();
    const numberFields = page.locator('input[type=number], input[inputmode=decimal], input[inputmode=numeric]').filter({ visible: true });
    check('He can type the quantity of a price-book part (45 m of cable)', (await numberFields.count()) > 1, 'only - and + one at a time');
    await tab(page, 'Media');
    await addPhoto(page, 'Before', await picture('before', 4000, 3000));
    await addPhoto(page, 'After', await picture('after', 4000, 3000));
    await customerSigns(page, 'P Naidoo, trustee');
    check('He cannot complete the job without the CoC', await button(page, 'Complete job').isDisabled());

    await tab(page, 'Work');
    await openCoc(page);
    const coc = await fillCoc(page);
    await shot(page, 'coc');
    await coc.submit();
    const accepted = await until(() => forms().length === 1, 5);
    check('A CoC with a test date next month and a -100 A main switch is refused', !accepted, forms());
    if (!accepted) {
        await coc.fill('Main switch rating', '100');
        await coc.fill('Date of test', '2027-01-12');
        await coc.submit();
        await until(() => forms().length === 1);
    }
    await at(`${DAY}11:50`, page);
    await button(page, 'Complete job').dblclick();
    check('Kagiso completes the job', await statusIs(id, 'COMPLETED'));
    await pause(page, 2000);
    const record = onRecord(id);
    check('His hours follow the job: 35 min travel, 3 h 45 on site', record.hours === 'TRAVEL 07:30-08:05, WRENCH 08:05-11:50', record.hours);
    check('Six quick taps save six sockets', record.parts.find((p) => p.name.startsWith('Double plug'))?.quantity === 6, record.parts);
    check('Both photos and the signature arrive', record.photos === 2 && record.signatures === 1, record);
    const mails = lane.messages(`"companyId" = '${companyId}' AND channel = 'EMAIL' AND payload::text LIKE '%CoC-%pdf%'`);
    check('The customer gets the CoC as a PDF, once', mails.length === 1, mails.length);
    const leaks = await money();
    check('Kagiso sees no money on screen, over the network or saved on his phone', leaks.length === 0, leaks);
    await shot(page, 'kagiso-done');
    await page.context().close();

    const office = await signIn('priya', LAPTOP);
    await go(office, `/jobs/${id}`);
    await office.getByText(/Electrical CoC record/).first().click();
    await pause(office);
    const actions = await office.getByRole('dialog').getByRole('button').allInnerTexts();
    await shot(office, 'office-coc');
    check('The office can correct, void or replace a wrong CoC', actions.some((a) => /correct|void|replace|reissue|amend/i.test(a)), actions);
    await office.context().close();
}

/** One whole visit on the phone. The phone's clock moves with him; the server's does not. */
async function visit(page, title, { leave, arrive, done, part, note, photos }) {
    await openJob(page, title);
    await moveClock(page, `${DAY}${leave}`);
    await button(page, 'Start route').click();
    await pause(page, 400);
    await moveClock(page, `${DAY}${arrive}`);
    await button(page, 'Arrive on site').click();
    await pause(page, 400);
    await tickChecklist(page);
    await addPart(page, part);
    await tab(page, 'Media');
    for (const [tag, file] of photos) await addPhoto(page, tag, file);
    await addNote(page, note);
    await customerSigns(page, 'Mr J Botha');
    await moveClock(page, `${DAY}${done}`);
    await button(page, 'Complete job').click();
    await pause(page, 1500);
}

async function thembaWithoutSignal() {
    const id = jobs.thembaTue;
    await lane.setClock(`${DAY}08:20`);
    let page = await signIn('themba', SMALL_PHONE);
    const phoneContext = page.context();
    let money = watchMoney(page);
    await seen(page.getByText('Open job')).click();
    await openCoc(page);
    check('Themba is told he may not issue a CoC', (await cocSheet(page).count()) === 0 && /Ask the office to give you/.test(await textOf(page)));
    await page.reload();
    await settle(page);
    await pause(page, 2000);

    await phoneContext.setOffline(true);
    const big = await picture('before', 4000, 3000);
    await visit(page, 'Replace lights, plugs or switches', {
        leave: '08:40',
        arrive: '09:02',
        done: '10:07',
        part: 'Light switch',
        note: 'Kitchen plug was burnt, isolator is loose.',
        photos: [['Before', big], ['After', await picture('after', 2000, 1500)]],
    });
    await shot(page, 'offline-done');
    const leaksBeforeReopening = await money();
    await page.close();
    page = await phoneContext.newPage();
    money = watchMoney(page);
    page.setDefaultTimeout(12_000);
    await page.goto(`${lane.web}/`);
    await pause(page, 2500);
    const reopened = await textOf(page);
    check('The app reopens without signal and still holds his work', /changes will sync when you reconnect/.test(reopened), reopened.slice(0, 200));

    await at(`${DAY}10:30`, page);
    for (const ms of [900, 1500, 700]) {
        await phoneContext.setOffline(false);
        await pause(page, ms);
        await phoneContext.setOffline(true);
        await pause(page, 900);
    }
    const network = await phoneContext.newCDPSession(page);
    await phoneContext.setOffline(false);
    await network.send('Network.emulateNetworkConditions', { offline: false, latency: 700, downloadThroughput: 50_000, uploadThroughput: 40_000 });
    check('His job reaches the office when the signal comes and goes', await statusIs(id, 'COMPLETED'));
    await until(() => onRecord(id).photos >= 2, 30);
    await network.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await pause(page, 1500);
    const record = onRecord(id);
    check('The hours are when he tapped, not when it synced', record.hours === 'TRAVEL 08:40-09:02, WRENCH 09:02-10:07', record.hours);
    check('Everything arrives exactly once', record.parts.length === 1 && record.photos === 2 && record.signatures === 1 && record.notes === 1, record);
    const leaks = [...leaksBeforeReopening, ...(await money())];
    check('Themba sees no money on screen, over the network or saved on his phone', leaks.length === 0, leaks);
    return page;
}

async function officeChangesThePlan(page) {
    await lane.setClock(`${DAY}10:35`);
    const cancelled = await book('Geyser isolator', '10:40', '11:20');
    const moved = await book('Stove isolator', '11:30', '12:10');
    await moveClock(page, `${DAY}10:36`);
    await go(page, '/home');
    await seen(page.getByText('Stove isolator')).waitFor();
    await pause(page, 2000);
    await page.context().setOffline(true);
    const file = await picture('switch', 1600, 1200);
    await visit(page, 'Geyser isolator', { leave: '10:40', arrive: '10:50', done: '11:20', part: 'Light switch', note: 'New isolator fitted.', photos: [['After', file]] });
    await visit(page, 'Stove isolator', { leave: '11:25', arrive: '11:35', done: '12:05', part: 'Light switch', note: 'Stove isolator swopped.', photos: [['After', file]] });

    await at(`${DAY}12:20`, page);
    const office = await lane.signIn(people.priya);
    const since = (await lane.now()).toISOString();
    await office('POST', `/jobs/${cancelled}/cancel`, { reason: 'Customer phoned to cancel', notifyCustomer: false });
    await office('PATCH', `/schedule/jobs/${moved}`, { techId: people.kagiso.id });
    await page.context().setOffline(false);
    await until(async () => /failed to sync|All changes synced/.test(await textOf(page)));
    await pause(page, 3000);
    await shot(page, 'office-changed-plan');

    const lost = onRecord(moved);
    const told = () => [...notices('priya', since), ...notices('zanele', since)].filter((n) => /isolator/.test(n.message));
    check('Work he finished before the job was given to Kagiso is kept, or the office is told', lost.parts.length > 0 || told().some((n) => /Stove/.test(n.message)), { ...lost, told: told() });
    const half = onRecord(cancelled);
    check('Hours he worked on a job cancelled behind his back are kept, or the office is told', half.hours !== '' || told().some((n) => /Geyser/.test(n.message)), { ...half, told: told() });

    await office('PATCH', `/schedule/jobs/${moved}`, { techId: people.themba.id });
    if (await button(page, /failed to sync/).count()) {
        await button(page, /failed to sync/).click();
        for (let left = 12; left && (await button(page, 'Retry').count()); left--) {
            await button(page, 'Retry').click();
            await pause(page, 900);
        }
        await page.keyboard.press('Escape');
    }
    check('Given back to him, a retry sends it all', (await statusIs(moved, 'COMPLETED')) && onRecord(moved).hours === 'TRAVEL 11:25-11:35, WRENCH 11:35-12:05', onRecord(moved));
    return moved;
}

async function pausesAndOverlaps(page) {
    const first = await book('Kitchen plugs', '12:40', '13:20');
    const second = await book('Passage light', '13:30', '14:30');
    await at(`${DAY}12:30`, page);
    await go(page, '/home');
    await openJob(page, 'Kitchen plugs');
    await button(page, 'Start route').click();
    await statusIs(first, 'EN_ROUTE');
    await at(`${DAY}12:40`, page);
    await button(page, 'Arrive on site').click();
    await statusIs(first, 'ON_SITE');
    await at(`${DAY}12:50`, page);
    await button(page, 'Pause').click();
    await button(page, 'Waiting for parts').click();
    await statusIs(first, 'PAUSED');
    await at(`${DAY}13:00`, page);
    await button(page, 'Resume').click();
    await until(() => onRecord(first).status !== 'PAUSED');
    check('Resume after a pause puts him back on site', onRecord(first).status === 'ON_SITE', onRecord(first));
    if (await button(page, 'Arrive on site').count()) await button(page, 'Arrive on site').click();
    await statusIs(first, 'ON_SITE');
    await customerSigns(page, 'Mr J Botha');

    await at(`${DAY}13:20`, page);
    await openJob(page, 'Passage light');
    await button(page, 'Start route').click();
    await statusIs(second, 'EN_ROUTE');
    await at(`${DAY}13:30`, page);
    await button(page, 'Arrive on site').click();
    await statusIs(second, 'ON_SITE');
    await at(`${DAY}13:45`, page);
    await openJob(page, 'Kitchen plugs');
    await button(page, 'Complete job').click();
    await statusIs(first, 'COMPLETED');

    await at(`${DAY}14:10`, page);
    await openJob(page, 'Passage light');
    await addTypedPart(page, 'Lamp holder');
    await customerSigns(page, 'Mr J Botha');
    await pause(page, 1500);
    await button(page, 'Customer paid on site').click();
    await page.fill('#field-pay-ref', 'Cash slip 12');
    await button(page, 'Record payment').click();
    await pause(page, 2000);
    await shot(page, 'cash');
    await at(`${DAY}14:20`, page);
    await button(page, 'Complete job').click();
    await statusIs(second, 'COMPLETED');
    check('Finishing the forgotten job leaves the running job\'s clock alone', onRecord(second).hours === 'TRAVEL 13:20-13:30, WRENCH 13:30-14:20', onRecord(second).hours);

    const office = await signIn('priya', LAPTOP);
    await go(office, `/jobs/${second}`);
    check('The office can see he took cash, also when a part still needs a price', /cash/i.test(await office.locator('main').innerText()), 'nothing on the job page');
    await office.context().close();
    return [first, second];
}

async function forgottenOvernight(page) {
    const id = await book('Outside plug', '15:00', '16:00');
    await at(`${DAY}14:45`, page);
    await go(page, '/home');
    await openJob(page, 'Outside plug');
    await button(page, 'Start route').click();
    await statusIs(id, 'EN_ROUTE');
    await at(`${DAY}15:00`, page);
    await button(page, 'Arrive on site').click();
    await statusIs(id, 'ON_SITE');
    await customerSigns(page, 'Mr J Botha');

    await at('2027-01-13T07:30', page);
    await go(page, '/home');
    await openJob(page, 'Outside plug');
    await button(page, 'Complete job').click();
    await statusIs(id, 'COMPLETED');

    const office = await signIn('priya', LAPTOP);
    await go(office, '/time-tracking');
    const row = office.locator('tr').filter({ hasText: 'Outside plug' }).filter({ hasText: 'On site' });
    await row.waitFor();
    await shot(office, 'overnight-hours');
    const text = (await row.innerText()).replace(/\s+/g, ' ');
    check('A night left on the clock is marked for the office to check', /check|review/i.test(text), text);
    await row.locator('button').first().click();
    const dialog = office.getByRole('dialog');
    await dialog.locator('input[type=datetime-local]').nth(1).fill(`${DAY}15:50`);
    await dialog.locator('input, textarea').last().fill('Forgot to complete, left at 15:50');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    check('The office can correct the hours', await until(() => onRecord(id).hours === 'TRAVEL 14:45-15:00, WRENCH 15:00-15:50', 5), onRecord(id).hours);
    await office.context().close();
    return id;
}

async function zaneleBetweenOfficeAndField() {
    const id = jobs.zaneleTue;
    await lane.setClock(`${DAY}13:25`);
    const page = await signIn('zanele', PHONE);
    page.on('dialog', (d) => d.accept());
    await viewSwitch(page, 'field');
    await page.getByText('Hi Zanele').waitFor();
    await openJob(page, 'Fault finding and repair');
    await button(page, 'Start route').click();
    await statusIs(id, 'EN_ROUTE');
    await at(`${DAY}13:55`, page);
    await button(page, 'Arrive on site').click();
    await statusIs(id, 'ON_SITE');
    await addPart(page, 'Electrician');

    await page.context().setOffline(true);
    await tickChecklist(page);
    await viewSwitch(page, 'office');
    check('Without signal she is told why she cannot switch view', await seen(page.getByText('You need signal to switch views')).isVisible());
    await page.context().setOffline(false);
    await until(() => lane.sql(`SELECT count(*)::int AS n FROM "JobChecklist" WHERE "jobId" = '${id}' AND required AND NOT "isCompleted"`)[0].n === 0);
    await go(page, '/home');

    await viewSwitch(page, 'office');
    await page.getByText(/Good day, Zanele/).waitFor();
    await go(page, `/jobs/${id}`);
    check('In office view she sees her own job on site with its price', /ON SITE/i.test(await textOf(page)) && /595/.test(await page.locator('main').innerText()));
    await viewSwitch(page, 'field');
    await page.getByText('Hi Zanele').waitFor();

    await at(`${DAY}14:40`, page);
    await openJob(page, 'Fault finding and repair');
    await customerSigns(page, 'G M Dube');
    await pause(page, 1200);
    await button(page, 'Complete job').click();
    await statusIs(id, 'COMPLETED');
    await button(page, 'Customer paid on site').click();
    await button(page, 'Record payment').click();
    const invoice = () => lane.sql(`SELECT status, total::float AS total, balance::float AS balance FROM "Invoice" WHERE "jobId" = '${id}'`);
    await until(() => invoice()[0]?.status === 'PAID', 8);
    check('Gogo Dube\'s cash settles her invoice of R684.25', invoice().length === 1 && invoice()[0].total === 684.25 && invoice()[0].balance === 0, invoice());
    const record = onRecord(id);
    check('Switching views loses nothing', record.hours === 'TRAVEL 13:25-13:55, WRENCH 13:55-14:40' && record.parts.length === 1 && record.signatures === 1, record);
    await shot(page, 'zanele-done');
    await page.context().close();
}

try {
    await kagisoAtTheBodyCorporate();
    await zaneleBetweenOfficeAndField();
    const themba = await thembaWithoutSignal();
    const moved = await officeChangesThePlan(themba);
    const [kitchen, passage] = await pausesAndOverlaps(themba);
    const outside = await forgottenOvernight(themba);
    const done = { manor: jobs.kagisoTue, botha: jobs.thembaTue, dube: jobs.zaneleTue, stove: moved, kitchen, passage, outside };
    lane.state.tuesday = {
        paid: [jobs.zaneleTue],
        completed: Object.fromEntries(Object.entries(done).map(([name, jobId]) => [name, { jobId, parts: onRecord(jobId).parts }])),
    };
    lane.save();
} catch (error) {
    check('Tuesday finished', false, error.stack);
    for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${lane.shots}/tue-stopped-${i}.png` });
} finally {
    await browser.close();
}
finish();
