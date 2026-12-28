// Monday 11 January 2027: a new electrical firm sets itself up, quotes and books its first week.
// Makes a new firm on every run and leaves its people, customers, quotes and jobs in lane.state.
//   cd apps/web && QA_LANE=0 node scripts/qa-full-week/mon.mjs
import { createHash, randomBytes } from 'node:crypto';
import { chromium } from '@playwright/test';
import { LAPTOP, MONEY, PHONE, SMALL_PHONE, checker, device, openLane, settle, textOf } from './lib.mjs';

const lane = openLane();
const { check, finish } = checker('Mon');
for (const key of Object.keys(lane.state)) delete lane.state[key];

const run = Date.now().toString(36).slice(-6);
const digits = String(Date.now()).slice(-8);
const secret = (name) => `${name}-${randomBytes(6).toString('hex')}A1`;
const at = (person, domain = 'khumalo') => `${person}.${run}@${domain}.example.test`;

const people = {
    zanele: { email: at('zanele'), password: secret('zk') },
    priya: { email: at('priya'), password: secret('pg') },
    kagiso: { email: at('kagiso'), password: secret('km') },
    themba: { phone: `07${digits}`, pin: `48${Number(digits.slice(-4)) + 1000}`.slice(0, 6) },
};
const spaced = (phone) => phone.replace(/(...)(...)(....)/, '$1 $2 $3');

const browser = await chromium.launch();
const go = async (page, path) => {
    await page.goto(lane.web + path);
    await settle(page);
};
const shot = (page, name) => page.screenshot({ path: `${lane.shots}/mon-${name}.png` });
const main = (page) => page.locator('main').innerText();
const dialog = (page) => page.getByRole('dialog');
const typeOver = async (field, text) => {
    await field.click();
    await field.press('Control+a');
    await field.pressSequentially(text);
};
const idIn = (page, kind) => new RegExp(`${kind}/([0-9a-f-]{36})`).exec(page.url())?.[1];
const errorsOn = async (page) => (await page.locator('.text-destructive, [role=alert]').allInnerTexts()).join(' ').trim();
const fits = async (page, name) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name} fits the screen`, wide <= 2, `${wide}px too wide`);
};

/** Test step: emails are fake and links are stored hashed, so give the newest invite a link we know. */
const inviteLink = (email) => {
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest('hex');
    lane.sql(`UPDATE "PasswordResetToken" SET "tokenHash" = '${hash}' WHERE id = (
        SELECT t.id FROM "PasswordResetToken" t JOIN "User" u ON u.id = t."userId"
        WHERE u.email = '${email}' AND t."usedAt" IS NULL ORDER BY t."createdAt" DESC LIMIT 1)`);
    return `/accept-invite?token=${token}`;
};

async function ownerSetsUp(companyId, temporaryPassword) {
    const page = await device(browser, lane, LAPTOP);
    await go(page, '/login');
    await page.fill('#email', people.zanele.email);
    await page.fill('#password', temporaryPassword);
    await page.click('button[type=submit]');
    await page.getByText('0 of 7 done').waitFor();
    check('New owner lands on the set-up checklist', true);
    check('Trial end date is on screen', /trial ends on 15 Jan 2027/.test(await textOf(page)));
    await shot(page, 'home-first');

    await go(page, '/settings/account');
    const changePassword = async (current) => {
        await page.fill('#currentPassword', current);
        await page.fill('#newPassword', people.zanele.password);
        await page.fill('#confirm', people.zanele.password);
        await page.getByRole('button', { name: 'Update password' }).click();
    };
    await changePassword('Not-the-password1');
    await page.getByText('Current password is incorrect').waitFor();
    await changePassword(temporaryPassword);
    await page.getByText('Password updated.').waitFor();
    check('Temporary password can be changed', true);

    await go(page, '/settings/company');
    const field = (name) => page.locator(`[name="settings.${name}"]`);
    const save = page.getByRole('button', { name: 'Save Changes' });
    await field('billing.taxNumber').fill('123');
    await save.click();
    await page.waitForTimeout(1200);
    check('A VAT number that is not 10 digits starting with 4 is refused', !/updated successfully/.test(await main(page)), 'saved "123" as the VAT number');

    const details = {
        'billing.taxNumber': '4870212345',
        'billing.companyRegistrationNumber': '2019/123456/07',
        'billing.eftDetails.bankName': 'FNB',
        'billing.eftDetails.accountName': 'Khumalo Electrical',
        'billing.eftDetails.accountNumber': '62000012345',
        'billing.eftDetails.branchCode': '250655',
        'billing.eftDetails.accountType': 'Cheque',
        'contact.phone': '033 342 0100',
        'contact.email': at('office'),
        'contact.address': '14 Boom Street, Pietermaritzburg, 3201',
    };
    await go(page, '/settings/company');
    for (const [name, value] of Object.entries(details)) await field(name).fill(value);
    await save.click();
    await page.getByText('updated successfully').waitFor();

    const art = await page.context().newPage();
    await art.setViewportSize({ width: 900, height: 240 });
    await art.setContent('<body style="margin:0;background:#0b3d5c;color:#ffd84d;font:bold 80px Arial;display:grid;place-items:center;height:240px">Khumalo Electrical</body>');
    const logo = await art.screenshot();
    await art.close();
    const upload = page.locator('input[type=file]');
    await upload.setInputFiles({ name: 'price list.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await page.getByText("isn't an image we can read").waitFor();
    await upload.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo });
    await page.getByText('Logo saved.').waitFor();
    await page.reload();
    await settle(page);
    check('Company details survive a refresh', (await field('billing.taxNumber').inputValue()) === '4870212345' && (await page.getByAltText('Company logo').isVisible()));

    await go(page, '/settings/business-hours');
    await page.fill('[name="mon.start"]', '18:00');
    await page.getByRole('button', { name: 'Save Hours' }).click();
    await page.getByText('Closing time must be after opening time').waitFor();
    for (const day of ['mon', 'tue', 'wed', 'thu', 'fri']) await page.fill(`[name="${day}.start"]`, '07:30');
    await page.fill('[name="sat.end"]', '12:00');
    await page.getByRole('button', { name: 'Save Hours' }).click();
    await page.getByText('Business hours saved.').waitFor();

    await go(page, '/home');
    await page.getByText('3 of 7 done').waitFor();
    await page.getByRole('button', { name: 'Add electrical pack' }).dblclick();
    await page.getByText('5 of 7 done').waitFor();
    check('Checklist ticks company, bank, logo, job types and price book', true);
    const counts = () =>
        lane.sql(`SELECT (SELECT count(*) FROM "JobTemplate" WHERE "companyId" = '${companyId}') AS types,
            (SELECT count(*) FROM "PriceBookItem" WHERE "companyId" = '${companyId}') AS prices,
            (SELECT count(*) FROM "DigitalFormTemplate" WHERE "companyId" = '${companyId}') AS forms`)[0];
    check('A double click adds the starter pack once', JSON.stringify(counts()) === '{"types":7,"prices":20,"forms":1}', counts());

    await go(page, '/settings/price-book');
    const setPrice = async (item, price, how = (input, value) => input.fill(value)) => {
        await page.getByPlaceholder('Search name, SKU…').fill(item);
        const row = page.getByRole('row').filter({ has: page.getByText(item, { exact: true }) });
        await page.waitForTimeout(500);
        await row.locator('button:has(svg.lucide-pencil)').click();
        const input = dialog(page).locator('input[type=number], input[inputmode=decimal]').first();
        await how(input, price);
        await dialog(page).getByRole('button', { name: 'Save changes' }).click();
        await dialog(page).waitFor({ state: 'hidden' });
        return Number(lane.sql(`SELECT "unitPrice" AS price FROM "PriceBookItem" WHERE "companyId" = '${companyId}' AND name = '${item}'`)[0].price);
    };
    const typed = await setPrice('Call-out fee', '725,50', typeOver);
    check('A price typed the way the app shows it (725,50) is R725.50', typed === 725.5, `saved as R${typed}`);
    await setPrice('Call-out fee', '725.50');
    await setPrice('Electrician, per hour', '595');
    await setPrice('DB board 12-way', '1145');

    await go(page, '/job-templates');
    await page.getByText('Add a ready-made pack for your trade').click();
    await page.getByText('Added', { exact: true }).waitFor();
    const again = await (await lane.signIn(people.zanele))('POST', '/starter-packs/electrical/apply');
    check('Running the pack again adds nothing and keeps her own prices', again.ok && again.body.data.priceItemsAdded === 0 && again.body.data.jobTypesAdded === 0, again.body);
    await go(page, '/forms');
    check('The CoC form is there and required', /Electrical CoC record/.test(await main(page)) && /Required to complete/.test(await main(page)));
    await go(page, '/settings/notifications');
    check('The pack wording is an electrician talking', /your electrician from/.test(await page.locator('textarea').first().inputValue()));

    await go(page, '/settings/users');
    const add = async (person, first, last, role, method) => {
        await page.getByRole('button', { name: 'Add Member' }).click();
        await page.fill('#firstName', first);
        await page.fill('#lastName', last);
        await page.selectOption('#role', role);
        if (method) await dialog(page).getByText(method, { exact: true }).click();
        if (!person.email) return;
        await page.fill('#email', person.email);
        await dialog(page).getByRole('button', { name: 'Send invite' }).click();
        await dialog(page).waitFor({ state: 'hidden' });
    };
    await add(people.priya, 'Priya', 'Govender', 'OFFICE');
    await add(people.kagiso, 'Kagiso', 'Molefe', 'TECHNICIAN', 'Invite by email');
    await add(people.themba, 'Themba', 'Ndlovu', 'TECHNICIAN');
    await page.fill('#phone', '082 555');
    const getLink = dialog(page).getByRole('button', { name: 'Add and get PIN link' });
    await getLink.click();
    await page.waitForTimeout(1000);
    const complaint = await dialog(page).locator('form').innerText();
    check('A wrong cellphone number is explained', !/Validation failed/.test(complaint), 'only says "Validation failed"');
    await page.fill('#phone', spaced(people.themba.phone));
    await getLink.click();
    people.themba.link = await page.getByLabel('PIN link', { exact: true }).inputValue();
    const whatsapp = await dialog(page).getByRole('link', { name: /Send on WhatsApp/ }).getAttribute('href');
    check('WhatsApp button goes to his number', whatsapp.startsWith(`https://wa.me/27${people.themba.phone.slice(1)}`), whatsapp.slice(0, 40));
    await page.keyboard.press('Escape');

    const row = (name) => page.getByRole('row', { name });
    for (const name of [/Kagiso/, /Zanele/]) {
        await row(name).getByRole('checkbox').click();
        await row(name).getByText('Allowed').waitFor();
    }
    const cost = page.getByLabel('Hourly cost for Kagiso Molefe');
    await cost.fill('180');
    await cost.press('Enter');
    await row(/Zanele/).getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel(/Also does jobs/).check();
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Switch to field view' }).waitFor();
    check('Owner can switch to the field view', true);
    check('Team page counts 4 of 5 people', /4 of 5 people on your Team plan/.test(await main(page)));
    await shot(page, 'team');

    const saved = lane.sql(`SELECT id, "firstName", "hourlyCost", permissions, "worksInField" FROM "User" WHERE "companyId" = '${companyId}'`);
    const of = (name) => saved.find((u) => u.firstName === name);
    for (const [key, person] of Object.entries(people)) person.id = of(key[0].toUpperCase() + key.slice(1)).id;
    check(
        'CoC rights, hourly cost and field work are saved',
        of('Kagiso').permissions?.canIssueCoC && Number(of('Kagiso').hourlyCost) === 180 && of('Zanele').permissions?.canIssueCoC && of('Zanele').worksInField && !of('Themba').permissions?.canIssueCoC,
        saved,
    );
    return page;
}

async function acceptInvite(person, options, name) {
    const page = await device(browser, lane, options);
    const link = inviteLink(person.email);
    const submit = async (target, password, confirm = password) => {
        await target.fill('#password', password);
        await target.fill('#confirm', confirm);
        await target.click('button[type=submit]');
    };
    await go(page, link);
    await submit(page, person.password, 'Different1');
    await page.getByText('Passwords do not match').waitFor();
    await submit(page, person.password);
    await page.waitForURL((u) => u.pathname === '/home');
    await settle(page);
    check(`${name} gets in with the invite`, true);
    const second = await device(browser, lane, options);
    await go(second, link);
    await submit(second, person.password);
    await second.getByText(/invalid or has expired/).waitFor();
    check(`${name}'s invite link works only once`, true);
    await second.context().close();
    return page;
}

async function thembaSetsHisPin() {
    const { phone, pin, link } = people.themba;
    const page = await device(browser, lane, SMALL_PHONE);
    await page.goto(link);
    const choose = async (target, first, again = first) => {
        await target.fill('#pin', first);
        await target.fill('#confirm', again);
        await target.click('button[type=submit]');
    };
    await choose(page, pin, '482916');
    await page.getByText('The two PINs are not the same').waitFor();
    await choose(page, '123456');
    await page.getByRole('button', { name: 'Save PIN and sign in' }).waitFor();
    await page.waitForTimeout(1000);
    const said = await textOf(page);
    await shot(page, 'easy-pin');
    check('An easy PIN (123456) is refused with the reason', /too easy|easy to guess/i.test(said), said.slice(-160));
    await choose(page, pin);
    await page.waitForURL((u) => u.pathname === '/home');
    await page.getByText("You're clear for now").waitFor();
    check('Themba gets in without an email address', true);
    await fits(page, "Themba's first screen");

    const second = await device(browser, lane, SMALL_PHONE);
    await second.goto(link);
    await choose(second, '739184');
    await second.getByText(/expired or was already used/).waitFor();
    check('His PIN link works only once', true);
    await second.context().close();

    await page.locator('button:has(svg.lucide-menu)').first().click();
    await page.getByRole('button', { name: 'Log out' }).last().click();
    await page.waitForURL(/login/);
    await page.getByRole('button', { name: 'Cellphone and PIN' }).click();
    const signIn = async (number, code) => {
        await page.fill('#phone', number);
        await page.fill('#pin', code);
        await page.click('button[type=submit]');
    };
    await signIn(spaced(phone), '739184');
    await page.getByText(/do not match/).waitFor();
    await signIn(`+27 ${phone.slice(1)}`, pin);
    await page.waitForURL((u) => u.pathname === '/home');
    check('Themba signs out, gets the PIN wrong, and gets back in', true);
    await page.context().close();
}

async function addCustomers(page) {
    const fill = async (customer) => {
        for (const [key, value] of Object.entries(customer)) {
            if (key === 'customerType') await page.selectOption('#customerType', value);
            else await page.fill(`#${key}`, value);
        }
    };
    const create = async () => {
        await page.getByRole('button', { name: 'Create Customer' }).click();
        await page.waitForURL(/customers\/[0-9a-f-]{36}/, { timeout: 2500 }).catch(() => undefined);
        return idIn(page, 'customers');
    };
    const edit = async (id, change) => {
        await go(page, `/customers/${id}`);
        await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
        for (const [key, value] of Object.entries(change)) {
            if (key === 'status') await page.selectOption('#edit-status', value);
            else await page.fill(`#edit-${key}`, value);
        }
        await page.getByRole('button', { name: 'Save changes' }).click();
        await dialog(page).waitFor({ state: 'hidden' });
    };
    const pmb = { city: 'Pietermaritzburg', state: 'KwaZulu-Natal', zip: '3201' };
    const mrsEbrahim = { name: 'Mrs Fatima Ebrahim', email: at('fatima', 'mail'), address: '22 Alexandra Road, Scottsville', ...pmb };

    await go(page, '/customers/new');
    await fill({ ...mrsEbrahim, phone: '12', state: '', zip: '' });
    await create();
    check('New customer says what is missing (province, postal code)', await errorsOn(page), 'the button does nothing and says nothing');
    await fill(pmb);
    let ebrahim = await create();
    check('A phone number like "12" is refused', !ebrahim, 'saved, so no SMS or WhatsApp will ever reach her');
    if (ebrahim) await edit(ebrahim, { phone: '+27 82 555 0142' });
    else {
        await fill({ phone: '+27 82 555 0142' });
        ebrahim = await create();
    }

    await go(page, '/customers/new');
    await fill({ ...mrsEbrahim, phone: '082 555 0142' });
    const copy = await create();
    check('Adding the same person twice gives a warning', !copy, 'second Mrs Ebrahim with the same email and phone, no warning');
    if (copy) await edit(copy, { status: 'ARCHIVED' });

    const add = async (customer) => {
        await go(page, '/customers/new');
        await fill(customer);
        const id = await create();
        if (!id) throw new Error(`${customer.name} was not saved: ${await errorsOn(page)}`);
        return id;
    };
    const botha = await add({ name: 'Mr Johan Botha', phone: `083 5${digits.slice(-6, -4)} ${digits.slice(-4)}`, address: '7 Oribi Road, Hayfields', ...pmb });
    const dube = await add({ name: 'Gogo Mavis Dube', phone: `033 39${digits.slice(-5, -4)} ${digits.slice(-4)}`, address: '118 Edendale Road, Imbali', ...pmb, zip: '3209' });
    const spar = await add({ name: 'Greendale Spar', customerType: 'COMMERCIAL', contactPerson: 'Mr Naidoo, store manager', email: at('manager', 'spar'), phone: '082-555-0177', address: '41 Greendale Road', city: 'Howick', state: 'KwaZulu-Natal', zip: '3290' });

    await go(page, '/customers/new');
    const bodyCorporate = { name: 'Midlands Manor Body Corporate', customerType: 'BODY_CORPORATE', contactPerson: 'Mrs Pillay, chair of trustees', email: at('trustees', 'manor'), phone: '033 343 5500', paymentTermsDays: '30', billingAddress: 'PO Box 412, Pietermaritzburg, 3200', address: '1 Howick Road, Block A', ...pmb };
    await fill({ ...bodyCorporate, vatNumber: '1234567890' });
    await create();
    check("A customer's wrong VAT number is explained", /10 digits starting with 4/.test(await errorsOn(page)));
    await page.fill('#vatNumber', '4550198765');
    const manor = await create();
    await settle(page);
    await page.getByRole('button', { name: /Sites & equipment/ }).or(page.getByRole('tab', { name: /Sites & equipment/ })).first().click();
    await page.getByRole('button', { name: 'Add site' }).click();
    for (const [id, value] of Object.entries({ addr1: '15 Hilton Avenue', city: 'Hilton', state: 'KwaZulu-Natal', zip: '3245' })) await page.fill(`#${id}`, value);
    await dialog(page).getByRole('button', { name: 'Add site' }).click();
    await page.getByText('15 Hilton Avenue').first().waitFor();

    const sites = lane.sql(`SELECT p.id, p."customerId", p."addressLine1" FROM "Property" p WHERE p."customerId" IN ('${[ebrahim, botha, dube, spar, manor].join("','")}')`);
    const propertyOf = (id) => sites.find((s) => s.customerId === id).id;
    const manorSites = ['1 Howick Road', '15 Hilton Avenue'].map((start) => sites.find((s) => s.customerId === manor && s.addressLine1.startsWith(start))?.id);
    check('The body corporate has two sites', manorSites.every(Boolean), sites);
    return {
        ebrahim: { id: ebrahim, propertyId: propertyOf(ebrahim) },
        botha: { id: botha, propertyId: propertyOf(botha) },
        dube: { id: dube, propertyId: propertyOf(dube) },
        spar: { id: spar, propertyId: propertyOf(spar) },
        manor: { id: manor, propertyId: manorSites[0], propertyIds: manorSites },
    };
}

async function sendQuotes(page, customers) {
    const box = dialog(page);
    const lineInput = (row, column) => box.locator('.grid-cols-12').nth(row).locator('input').nth(column);
    const addItem = async (item, quantity) => {
        await page.getByPlaceholder('Search items…').fill(item);
        await box.locator('.divide-y button').filter({ hasText: item }).first().click();
        const row = (await box.locator('.grid-cols-12').count()) - 1;
        if (quantity) await lineInput(row, 1).fill(String(quantity));
        return row;
    };
    const customLine = async (name, quantity, price) => {
        const row = await box.locator('.grid-cols-12').count();
        await box.getByRole('button', { name: 'Custom item' }).click();
        await lineInput(row, 0).fill(name);
        await lineInput(row, 1).fill(String(quantity));
        await lineInput(row, 2).fill(String(price));
        return row;
    };
    const estimate = (id) => {
        const [row] = lane.sql(`SELECT status, subtotal, tax, total, "validUntil" FROM "Estimate" WHERE id = '${id}'`);
        return { ...row, money: [row.subtotal, row.tax, row.total].map(Number) };
    };
    const saveNew = async () => {
        await box.getByRole('button', { name: 'Create quote' }).click();
        await box.waitFor({ state: 'hidden' });
    };
    const openEdit = async () => {
        await page.getByRole('button', { name: 'Edit lines' }).click();
        await box.waitFor();
        await page.waitForTimeout(300);
    };
    const saveEdit = async () => {
        await box.getByRole('button', { name: 'Save quote' }).click();
        await box.waitFor({ state: 'hidden' });
        await settle(page);
    };

    await go(page, '/estimates');
    await page.getByRole('button', { name: /New quote/ }).first().click();
    await page.getByPlaceholder('Search customers…').fill('0825550142');
    await box.getByRole('button', { name: 'Mrs Fatima Ebrahim' }).first().click();
    check('Finds a customer by phone however it was typed', true);
    for (const [item, quantity] of [['DB board 12-way'], ['Circuit breaker 60 A main switch'], ['Earth leakage unit 63 A 30 mA'], ['Surge protection device'], ['Circuit breaker 20 A', 8], ['DB board replacement labour'], ['Electrical CoC inspection and certificate']]) await addItem(item, quantity);
    await customLine('Electrician, half an hour to label circuits', 0.5, 595);
    const discount = await customLine('Discount', 1, 0);
    await typeOver(lineInput(discount, 2), '-500');
    const discountShown = await lineInput(discount, 2).inputValue();
    check('A discount typed as -500 does not become an extra R500', Number(discountShown) <= 0, `the box shows "${discountShown}"`);
    await shot(page, 'quote-discount');
    await box.locator('.grid-cols-12').nth(discount).locator('button').click();
    await page.selectOption('#quote-job-type', { label: 'DB board replacement or upgrade' });
    await page.fill('#valid-until', '2027-01-04');
    await box.getByRole('button', { name: 'Create quote' }).click({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(1200);
    const refused = await box.isVisible();
    check('A quote cannot be created already expired', refused, 'valid until 4 Jan was accepted on 11 Jan');
    if (refused) {
        await page.fill('#valid-until', '2027-02-10');
        await saveNew();
    }
    if (!idIn(page, 'estimates')) await page.locator('main').getByText('Mrs Fatima Ebrahim').first().click();
    await page.waitForURL(/estimates\/[0-9a-f-]{36}/);
    await settle(page);
    const ebrahim = idIn(page, 'estimates');
    const before = estimate(ebrahim).money;
    check('Quote adds up: 9 775.00 + 297.50, VAT 1 510.88', before.join() === '10072.5,1510.88,11583.38', before);
    await openEdit();
    await page.fill('#valid-until', '2027-02-10');
    await saveEdit();
    const after = estimate(ebrahim).money;
    check('Changing only the date keeps half an hour as half an hour', after.join() === before.join(), `total went from ${before[2]} to ${after[2]}`);
    await openEdit();
    await box.locator('.grid-cols-12').nth(7).locator('button').click();
    await saveEdit();
    await page.getByRole('button', { name: 'Send approval link' }).click();
    await page.getByText('Quote sent', { exact: true }).first().waitFor();
    const link = (await textOf(page)).match(/\/portal\/[0-9a-f]+/)[0];
    check('Quote went out at R11 241.25', estimate(ebrahim).status === 'SENT' && estimate(ebrahim).money[2] === 11241.25, estimate(ebrahim));
    const toHer = lane.messages(`template = 'estimate_sent' AND ("toAddress" = '${at('fatima', 'mail')}' OR "toAddress" LIKE '%555 0142')`);
    check('Mrs Ebrahim got it by email and SMS', ['EMAIL', 'SMS'].every((c) => toHer.some((m) => m.channel === c && m.status === 'SENT')), toHer);

    const phone = await device(browser, lane, PHONE);
    await go(phone, link);
    await phone.waitForTimeout(500);
    const opened = await textOf(phone);
    await shot(phone, 'customer-opens-quote');
    check('The quote link opens on the quote', /Q-00001/.test(opened), 'she lands on "No jobs found"; the quote is behind the third tab');
    if (!/Q-00001/.test(opened)) await phone.getByRole('button', { name: /^(estimates|quotes)$/i }).click();
    const seen = await textOf(phone);
    check('She sees the same total and VAT', /R 11 241,25/.test(seen) && /R 1 466,25/.test(seen), seen.slice(0, 600));
    await fits(phone, 'The quote on her phone');
    await phone.context().close();

    await go(page, `/customers/${customers.manor.id}`);
    await page.getByRole('button', { name: 'New quote' }).or(page.getByRole('link', { name: 'New quote' })).first().click();
    await box.getByText('Midlands Manor Body Corporate').waitFor();
    await addItem('Double plug socket', 6);
    await addItem('Cable 2.5 mm² twin and earth, per metre', 45);
    await addItem('Light switch', 4);
    await addItem('Electrical CoC inspection and certificate');
    await customLine('Labour, 7.5 hours', 7.5, 595.33);
    await page.selectOption('#quote-job-type', { label: 'New circuit or plug points' });
    await page.fill('#valid-until', '2027-02-10');
    await saveNew();
    await page.waitForURL(/estimates\/[0-9a-f-]{36}/);
    const manor = idIn(page, 'estimates');
    check('Body corporate quote rounds to the cent', estimate(manor).money.join() === '9164.98,1374.75,10539.73', estimate(manor));
    await page.getByRole('button', { name: 'Send approval link' }).click();
    await page.getByText('Quote sent', { exact: true }).first().waitFor();

    await go(page, `/customers/${customers.dube.id}`);
    await page.getByRole('button', { name: 'New quote' }).or(page.getByRole('link', { name: 'New quote' })).first().click();
    await box.getByText('Gogo Mavis Dube').waitFor();
    await addItem('Light switch');
    await saveNew();
    await page.waitForURL(/estimates\/[0-9a-f-]{36}/);
    const dube = idIn(page, 'estimates');
    await page.getByRole('button', { name: 'Send approval link' }).click();
    await page.waitForTimeout(1500);
    await shot(page, 'quote-landline-only');
    const claimed = await page.getByText('Quote sent', { exact: true }).first().isVisible();
    check('Priya is told when a quote reached nobody (landline, no email)', !claimed, 'says Quote sent; the only message was skipped: Not a mobile number');
    // Test step: this quote was only for the check above, so the week starts without it.
    lane.sql(`DELETE FROM "Estimate" WHERE id = '${dube}'`);
    return { ebrahim, manor };
}

async function bookTheWeek(page) {
    const times = page.locator('input[type=datetime-local]');
    const choose = async ({ customer, site, type, tech }) => {
        await page.getByPlaceholder('Type a name, phone, or email…').fill(customer);
        await page.getByRole('button', { name: customer }).first().click();
        if (site) await page.locator('select').filter({ hasText: 'New address' }).selectOption({ label: site });
        await page.locator('select').filter({ hasText: 'DB board replacement' }).selectOption({ label: type });
        await page.waitForFunction(() => document.querySelector('input[placeholder="14 Main Rd"]')?.value);
        if (tech) await page.locator('select').filter({ hasText: 'Unassigned' }).selectOption({ label: tech });
    };
    const create = async () => {
        await page.getByRole('button', { name: 'Create Job' }).click();
        await page.waitForURL(/jobs\/[0-9a-f-]{36}/);
        return idIn(page, 'jobs');
    };
    const book = async (job, start, end) => {
        await go(page, '/jobs/quick');
        await choose(job);
        await times.nth(0).fill(start);
        await times.nth(1).fill(end);
        return create();
    };
    const minutes = async () => {
        const [start, end] = await times.evaluateAll((els) => els.map((e) => new Date(e.value).getTime()));
        return (end - start) / 60_000;
    };
    const manorA = '1 Howick Road, Block A, Pietermaritzburg';
    const lights = 'Replace lights, plugs or switches (90 min)';

    await go(page, '/schedule');
    await page.locator('button:has(svg.lucide-chevron-right)').first().click();
    await page.getByText('Tuesday 12 Jan 2027').waitFor();
    await page.waitForTimeout(500);
    const row = await page.getByText('Kagiso Molefe').first().boundingBox();
    const eight = await page.getByText('08:00', { exact: true }).first().boundingBox();
    await page.mouse.click(eight.x + eight.width / 2 + 3, row.y + 8);
    await page.waitForURL(/jobs\/quick/);
    await settle(page);
    await choose({ customer: 'Midlands Manor Body Corporate', site: manorA, type: 'New circuit or plug points (240 min)' });
    check('Clicking 08:00 on the board fills in the time', (await times.nth(0).inputValue()) === '2027-01-12T08:00', await times.nth(0).inputValue());
    check('A 4-hour job type books 4 hours', (await minutes()) === 240, `books ${await minutes()} minutes`);
    await times.nth(1).fill('2027-01-12T12:00');
    const kagisoTue = await create();

    const botha = { customer: 'Mr Johan Botha', type: lights };
    await go(page, '/jobs/quick');
    await choose({ ...botha, tech: 'Kagiso Molefe' });
    await times.nth(0).fill('2027-01-12T08:30');
    await times.nth(1).fill('2027-01-12T10:00');
    await page.getByRole('button', { name: 'Create Job' }).click();
    const clash = dialog(page).getByText('Double-book anyway?');
    await clash.waitFor();
    check('Double-booking Kagiso is stopped', true);
    const inView = await clash.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top >= 64 && bottom <= window.innerHeight;
    });
    await shot(page, 'double-booking');
    check('The double-booking message is on screen when it happens', inView, 'it shows at the top of the page, above what Priya can see');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await dialog(page).waitFor({ state: 'hidden' });
    await page.locator('select').filter({ hasText: 'Unassigned' }).selectOption({ label: 'Themba Ndlovu' });
    await times.nth(0).fill('2027-01-12T09:00');
    await times.nth(1).fill('2027-01-12T10:30');
    const thembaTue = await create();

    const zaneleTue = await book({ customer: 'Gogo Mavis Dube', type: 'Fault finding and repair (120 min)', tech: 'Zanele Khumalo' }, '2027-01-17T18:00', '2027-01-17T20:00');
    await page.getByText('You are closed on Sundays.').first().waitFor();
    check('Booking on a closed Sunday gives a warning', true);
    await settle(page);
    await page.getByRole('button', { name: 'Reschedule / reassign' }).click();
    await page.fill('#re-start', '2027-01-12T14:00');
    const end = await page.inputValue('#re-end');
    check('Moving a job keeps its length', end === '2027-01-12T16:00', `start moves to Tue 14:00, end stays ${end}: a 5-day job`);
    await page.fill('#re-end', '2027-01-12T16:00');
    await dialog(page).getByRole('button', { name: 'Re-assign' }).click();
    await dialog(page).waitFor({ state: 'hidden' });

    const thembaWed = await book({ customer: 'Midlands Manor Body Corporate', site: '15 Hilton Avenue, Hilton', type: lights, tech: 'Themba Ndlovu' }, '2027-01-13T10:00', '2027-01-13T11:30');
    const kagisoThu = await book({ customer: 'Greendale Spar', type: 'Electrical CoC inspection (180 min)', tech: 'Kagiso Molefe' }, '2027-01-14T09:00', '2027-01-14T12:00');

    await go(page, '/schedule');
    await page.getByRole('button', { name: 'Week' }).click();
    await page.waitForTimeout(600);
    await shot(page, 'week-board');
    return { kagisoTue, thembaTue, zaneleTue, thembaWed, kagisoThu };
}

async function techniciansLook(kagisoPage) {
    await go(kagisoPage, '/my-schedule');
    await kagisoPage.getByText('12', { exact: true }).first().click();
    await kagisoPage.getByText('New circuit or plug points').first().waitFor({ timeout: 4000 }).catch(() => undefined);
    const seen = await textOf(kagisoPage);
    await shot(kagisoPage, 'kagiso-schedule');
    check("Kagiso sees his jobs and nobody else's", /New circuit or plug points/.test(seen) && !/Botha/.test(seen), seen.slice(0, 400));
    check('Kagiso sees no money', !MONEY.test(seen), seen.match(MONEY)?.[0]);
}

async function ownerOnHerPhone() {
    const page = await device(browser, lane, PHONE);
    await go(page, '/login');
    await page.fill('#email', people.zanele.email);
    await page.fill('#password', people.zanele.password);
    await page.click('button[type=submit]');
    await page.getByText(/Good day, Zanele/).waitFor();
    await settle(page);
    check('Set-up checklist is gone once everything is done', !/of 7 done/.test(await textOf(page)));
    await shot(page, 'owner-phone');
    for (const path of ['/home', '/schedule', '/customers', '/estimates', '/settings/users', '/settings/company', '/jobs/quick']) {
        await go(page, path);
        await fits(page, `${path} on the owner's phone`);
    }
    await page.context().close();
}

const pages = [];
try {
    await lane.setClock('2027-01-11T07:00');
    const created = lane.operator('create-company', '--company', 'Khumalo Electrical', '--email', people.zanele.email, '--first', 'Zanele', '--last', 'Khumalo', '--plan', 'team');
    const companyId = /\(([0-9a-f-]{36})\)/.exec(created)[1];
    // Test step: the operator script runs on the real clock, so the trial end is set for this week.
    lane.sql(`UPDATE "Company" SET "trialEndsAt" = '2027-01-15T21:59:59Z' WHERE id = '${companyId}'`);

    const zanele = await ownerSetsUp(companyId, /Password: (\S+)/.exec(created)[1]);
    pages.push(zanele);

    await lane.setClock('2027-01-11T08:30');
    const priya = await acceptInvite(people.priya, LAPTOP, 'Priya');
    const kagiso = await acceptInvite(people.kagiso, PHONE, 'Kagiso');
    pages.push(priya, kagiso);
    await thembaSetsHisPin();
    const customers = await addCustomers(priya);
    const quotes = await sendQuotes(priya, customers);
    const jobs = await bookTheWeek(priya);
    const { link: _used, ...themba } = people.themba;
    Object.assign(lane.state, { companyId, run, people: { ...people, themba }, customers, quotes, jobs });
    lane.save();

    await techniciansLook(kagiso);
    await ownerOnHerPhone();

    const planned = lane.sql(`SELECT id, "techId", "scheduledStart" FROM "Job" WHERE "companyId" = '${companyId}' AND status = 'ASSIGNED'`);
    check('The week has its five jobs', planned.length === 5 && Object.values(jobs).every((id) => planned.some((j) => j.id === id)), planned);
    check('No screen crashed or got a server error', pages.every((p) => p.problems.length === 0), pages.flatMap((p) => p.problems));
} catch (error) {
    check('Monday finished', false, error.message);
    for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${lane.shots}/mon-stopped-${i}.png` });
} finally {
    await browser.close();
}
finish();
