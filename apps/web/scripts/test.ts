import { parseStatementText, statementDate } from '../src/components/finance/statement-parser.ts';
import { createRequestKeys } from '../src/lib/request-key.ts';
import { readFileSync } from 'node:fs';
import { appPath, homeJobPath } from '../src/lib/home-path.ts';
import { plans } from '../src/lib/site/content.ts';
import assert from 'node:assert/strict';
import {
    defaultCompanySettings,
    formatCurrency,
    normalizeCompanySettings,
} from '../src/lib/company-settings.ts';
import { isAccountPausedError, isRetryableError } from '../src/lib/network-error.ts';
import { displayName } from '../src/lib/schedule-utils.ts';
import { toCsv, csvMoney, csvDate, csvSlug, type CsvColumn } from '../src/lib/csv.ts';
import { normalizeNumberText } from '../src/lib/number-text.ts';
import { needsDefaultErrorToast } from '../src/lib/mutation-errors.ts';
import { isChangedElsewhere, mergeLatest } from '../src/lib/edit-merge.ts';
import { createSavedSlots, loadedSlot } from '../src/components/schedule/loaded-slot.ts';
import { afterDiscount, discountOn, discountText, draftError, fromDraft, grossSubtotal, linesSubtotal } from '../src/lib/discount.ts';
import { depositDraftError, depositOn, depositState, fromDepositDraft, toDepositDraft } from '../src/lib/deposit.ts';

const run = (name: string, fn: () => void) => {
    try {
        fn();
        console.log(`PASS ${name}`);
    } catch (error) {
        console.error(`FAIL ${name}`);
        throw error;
    }
};

run('a decimal comma is a decimal, never a hundred times the price', () => {
    const cases: [string, string | null][] = [
        ['725,50', '725.50'], ['725.50', '725.50'], ['4,5', '4.5'], ['0,125', '0.125'], ['1 250,50', '1250.50'],
        ['R 1\u00A0250,50', '1250.50'], ['1,250.50', '1250.50'], ['1.250,50', '1250.50'], ['1,250', '1250'],
        ['725,', '725'], [',5', '0.5'], ['-500', '-500'], ['', ''], ['-', null], ['12abc', null], ['1.2.3', null],
    ];
    for (const [typed, expected] of cases) assert.equal(normalizeNumberText(typed), expected, typed);
});

run('a discount preview matches what the server saves', () => {
    const percent = (value: number) => ({ type: 'PERCENT' as const, value });
    assert.equal(discountOn(333.33, percent(10)), 33.33);
    assert.equal(discountOn(0.05, percent(50)), 0.03);
    assert.equal(discountOn(1234.56, percent(12.5)), 154.32);
    assert.equal(afterDiscount(1000, { type: 'AMOUNT', value: '99.99' }), 900.01);
    assert.equal(afterDiscount(50, { type: 'AMOUNT', value: 80 }), 0);
    assert.equal(linesSubtotal(['0.1', 0.2, '33.335']), 33.64);
    assert.equal(grossSubtotal({ subtotal: '300.00', discountAmount: '33.33' }), 333.33);
    assert.equal(discountText({ discountType: 'PERCENT', discountValue: '10', discountLabel: 'Loyal customer' }), 'Discount: Loyal customer (10%)');
});

run('a discount that makes no sense is stopped in the form', () => {
    const draft = (type: 'PERCENT' | 'AMOUNT', value: string) => ({ type, value, label: '' });
    assert.equal(fromDraft(draft('PERCENT', '')), null);
    assert.equal(draftError(draft('PERCENT', ''), 100), null);
    assert.equal(draftError(draft('AMOUNT', '100'), 100), null);
    for (const bad of [draft('AMOUNT', '100.01'), draft('PERCENT', '101'), draft('PERCENT', '-5'), draft('PERCENT', '1.234')]) {
        assert.ok(draftError(bad, 100), bad.value);
    }
});

run('normalizeCompanySettings returns defaults for invalid input', () => {
    const settings = normalizeCompanySettings(null);

    assert.deepEqual(settings, defaultCompanySettings);
});

run('normalizeCompanySettings preserves nested overrides and fills missing fields', () => {
    const settings = normalizeCompanySettings({
        billing: {
            taxRate: 0,
            eftDetails: {
                bankName: 'Nedbank',
            },
        },
        contact: {
            email: 'ops@fieldio.app',
        },
    });

    assert.equal(settings.billing.taxRate, 0);
    assert.equal(settings.billing.taxLabel, 'VAT');
    assert.equal(settings.billing.eftDetails.bankName, 'Nedbank');
    assert.equal(
        settings.billing.eftDetails.paymentInstructions,
        'Use your invoice number as the payment reference.'
    );
    assert.equal(settings.contact.email, 'ops@fieldio.app');
    assert.equal(settings.contact.phone, '');
});

run('formatCurrency uses the configured locale and currency', () => {
    const output = formatCurrency(1234.5, {
        regional: {
            locale: 'en-ZA',
            currency: 'ZAR',
            homeMarket: 'ZA',
            timezone: 'Africa/Johannesburg',
        },
    });

    assert.match(output, /R/);
    assert.equal(output.replace(/[^\d]/g, ''), '123450');
});

run('toCsv emits a header row and CRLF line endings', () => {
    const cols: CsvColumn<{ a: string; b: number }>[] = [
        { header: 'A', value: (r) => r.a },
        { header: 'B', value: (r) => r.b },
    ];
    const out = toCsv(cols, [{ a: 'x', b: 1 }, { a: 'y', b: 2 }]);
    assert.equal(out, 'A,B\r\nx,1\r\ny,2');
});

run('toCsv quotes fields with commas, quotes and newlines (escaping " as "")', () => {
    const cols: CsvColumn<{ v: string }>[] = [{ header: 'V', value: (r) => r.v }];
    assert.equal(toCsv(cols, [{ v: 'a,b' }]), 'V\r\n"a,b"');
    assert.equal(toCsv(cols, [{ v: 'say "hi"' }]), 'V\r\n"say ""hi"""');
    assert.equal(toCsv(cols, [{ v: 'line1\nline2' }]), 'V\r\n"line1\nline2"');
});

run('toCsv renders null/undefined as empty and prepends no BOM', () => {
    const cols: CsvColumn<{ v: string | null }>[] = [{ header: 'V', value: (r) => r.v }];
    const out = toCsv(cols, [{ v: null }]);
    assert.equal(out, 'V\r\n');
    assert.notEqual(out.charCodeAt(0), 0xfeff);
});

run('csvMoney is a plain decimal with no symbol or thousands separator', () => {
    assert.equal(csvMoney(1234.5), '1234.50');
    assert.equal(csvMoney('2000'), '2000.00');
    assert.equal(csvMoney(null), '');
    assert.equal(csvMoney(''), '');
});

run('csvDate formats to ISO YYYY-MM-DD and blanks invalid input', () => {
    assert.equal(csvDate('2026-07-15T09:30:00.000Z'), '2026-07-15');
    assert.equal(csvDate(null), '');
    assert.equal(csvDate('not a date'), '');
});

run('csvSlug makes a filesystem-safe lowercase segment', () => {
    assert.equal(csvSlug('Paid & Overdue'), 'paid-overdue');
    assert.equal(csvSlug('  VAT 15% '), 'vat-15');
});

run('a read-only account is told apart from bad signal and from a real refusal', () => {
    const live = (status: number) => ({ response: { status } });
    assert.equal(isAccountPausedError(live(402)), true);
    assert.equal(isAccountPausedError({ status: 402 }), true, 'restored from the offline cache');
    assert.equal(isRetryableError(live(402)), false);
    for (const status of [400, 403, 409, 500]) assert.equal(isAccountPausedError(live(status)), false);
    assert.equal(isAccountPausedError(new Error('timeout')), false);
    assert.equal(isRetryableError(new Error('timeout')), true);
});

run('someone without an email still has a name', () => {
    assert.equal(displayName({ firstName: 'Bongani', email: null }), 'Bongani');
    assert.equal(displayName({ email: 'sipho@example.test' }), 'sipho');
    assert.equal(displayName({ email: null }), 'Unknown');
});

run('statement: takes the payment, never the running balance', () => {
    const { lines } = parseStatementText('2027/01/14, 2136.70, 50347.25, CAPITEC F EBRAHIM INV-00005');
    assert.deepEqual(lines, [{ date: '2027/01/14', amount: 2136.7, reference: 'CAPITEC F EBRAHIM INV-00005' }]);
});

run('statement: thousands separators, quotes and decimal commas stay one amount', () => {
    const amount = (row: string) => parseStatementText(row).lines[0]?.amount;
    assert.equal(amount('2027/01/14,2,205.11,50,347.25,INV-00005'), 2205.11);
    assert.equal(amount('2027/01/14,"2,205.11","50,347.25",INV-00005'), 2205.11);
    assert.equal(amount('2027/01/14;1150,50;8000,00;INV-00005'), 1150.5);
    assert.equal(amount('2027/01/14 EFT INV-00005 1 000.00 51 347.25'), 1000);
    assert.equal(amount('2027/01/14 EFT INV-00005 R 850.00'), 850);
    assert.equal(amount('2026-07-14, 1150.00, FNB EFT INV-00001 ACME'), 1150);
    assert.equal(amount('2027/01/14, 500, 850.00, INV-00005'), 850);
});

run('statement: money going out is skipped, not recorded as a payment', () => {
    const { lines, skipped } = parseStatementText('2027/01/14, -350.00, 50347.25, ENGEN\n2027/01/14, 90.00Dr, 50257.25, FEES');
    assert.deepEqual([lines.length, skipped], [0, 2]);
});

run('statement: a header row decides the columns', () => {
    const { lines, skipped } = parseStatementText(
        'Date,Description,Debit,Credit,Balance\n2027/01/14,INV-00005 EBRAHIM,,2136.70,50347.25\n2027/01/14,ENGEN,350.00,,49997.25'
    );
    assert.deepEqual(lines, [{ date: '2027/01/14', amount: 2136.7, reference: 'INV-00005 EBRAHIM' }]);
    assert.equal(skipped, 1);
});

run('statement: a bank date becomes the date received, day first, or nothing when it is not a real date', () => {
    assert.deepEqual(
        ['2027/01/14', '2027-1-4', '20270114', '14/01/2027', '14-01-2027', '14 Jan 2027'].map(statementDate),
        ['2027-01-14', '2027-01-04', '2027-01-14', '2027-01-14', '2027-01-14', '2027-01-14']
    );
    assert.deepEqual([undefined, '', '31/02/2027', '14 Jan', '01/14/2027', 'EFT'].map(statementDate), Array(6).fill(undefined));
});

run('sending the same payments again reuses the key until the server has answered', () => {
    let n = 0;
    const keys = createRequestKeys(() => `key-${++n}`);
    const batch = [{ invoiceId: 'i1', amount: 100 }];
    assert.equal(keys.keyFor(batch), 'key-1');
    assert.equal(keys.keyFor([{ invoiceId: 'i1', amount: 100 }]), 'key-1');
    assert.equal(keys.keyFor([{ invoiceId: 'i1', amount: 200 }]), 'key-2');
    keys.done();
    assert.equal(keys.keyFor([{ invoiceId: 'i1', amount: 200 }]), 'key-3');
});

run('loading the latest version keeps typing and shows what someone else saved', () => {
    const base = { title: 'Geyser', description: 'Gate 12', priority: 'LOW' };
    const typed = { ...base, title: 'Burst geyser', priority: 'HIGH' };
    const latest = { title: 'Geyser service', description: 'Gate 44', priority: 'HIGH' };
    assert.deepEqual(mergeLatest(base, typed, latest), {
        form: { title: 'Burst geyser', description: 'Gate 44', priority: 'HIGH' },
        theirs: { title: 'Geyser service' },
    });
    assert.equal(isChangedElsewhere({ response: { status: 409, data: { code: 'JOB_CHANGED' } } }), true);
    assert.equal(isChangedElsewhere({ response: { status: 409, data: { code: 'SCHEDULE_CONFLICT' } } }), false);
});

run('a second quick move starts from the first one until the board catches up', () => {
    const at = (hour: string) => `2027-01-13T${hour}:00:00.000Z`;
    const slot = (hour: string, techId = 't1') => ({ techId, vanId: null, start: at(hour), end: at(String(Number(hour) + 1).padStart(2, '0')) });
    const saved = (hour: string) => ({ techId: 't1', vanId: null, scheduledStart: at(hour), scheduledEnd: at(String(Number(hour) + 1).padStart(2, '0')) });
    const slots = createSavedSlots();
    assert.deepEqual(slots.current('j1', slot('08')), slot('08'));

    slots.remember('j1', slot('08'), saved('10'));
    assert.deepEqual(slots.current('j1', slot('08')), slot('10'));
    assert.deepEqual(slots.current('j2', slot('08')), slot('08'));
    // Someone else moved it since: what the refreshed board shows is the start.
    assert.deepEqual(slots.current('j1', slot('14', 't2')), slot('14', 't2'));
    assert.deepEqual(slots.current('j1', slot('08')), slot('08'));

    slots.remember('j1', slot('08'), saved('10'));
    slots.forget('j1');
    assert.deepEqual(slots.current('j1', slot('08')), slot('08'));
});

run('a job from the unscheduled list sends the booking it had, without an end it never showed', () => {
    assert.deepEqual(loadedSlot({ techId: undefined, vanId: 'v1', start: null }), { techId: null, vanId: 'v1', scheduledStart: null });
});

run('a failed save without its own error handling gets the default toast', () => {
    assert.equal(needsDefaultErrorToast({ options: {} }, false), true);
});

run('the default error toast leaves handled mutations and field actions alone', () => {
    assert.equal(needsDefaultErrorToast({ options: { onError: () => undefined } }, false), false);
    assert.equal(needsDefaultErrorToast({ options: {}, meta: { inlineError: true } }, false), false);
    assert.equal(needsDefaultErrorToast({ options: {} }, true), false);
});

run('a deposit preview matches what the server saves, to the cent', () => {
    assert.equal(depositOn(1150, fromDepositDraft({ type: 'PERCENT', value: '30' })), 345);
    assert.equal(depositOn(999.99, fromDepositDraft({ type: 'PERCENT', value: '33.33' })), 333.3);
    assert.equal(depositOn(1150, fromDepositDraft({ type: 'AMOUNT', value: '400.5' })), 400.5);
    assert.equal(fromDepositDraft({ type: 'AMOUNT', value: ' ' }), null);
    assert.deepEqual(toDepositDraft({ percent: 30, amount: 345 }), { type: 'PERCENT', value: '30' });
    assert.deepEqual(toDepositDraft({ percent: null, amount: 400 }), { type: 'AMOUNT', value: '400' });
});

run('a deposit that cannot be asked for says why', () => {
    const error = (type: 'PERCENT' | 'AMOUNT', value: string) => depositDraftError({ type, value }, 1000);
    assert.equal(error('PERCENT', ''), null);
    assert.equal(error('AMOUNT', '1000'), null);
    assert.match(error('AMOUNT', '1000.01')!, /more than the quote total/);
    assert.match(error('PERCENT', '101')!, /100%/);
    assert.match(error('AMOUNT', '10.005')!, /two decimals/);
    assert.match(error('AMOUNT', '-1')!, /above zero/);
});

run('a deposit only reads as unpaid while the customer can still pay it', () => {
    const deposit = { percent: 30, amount: 300, paid: 0, due: 300, payable: true, toRefund: 0, payments: [] };
    assert.equal(depositState(deposit), 'NOT_PAID');
    assert.equal(depositState({ ...deposit, paid: 100, due: 200 }), 'PART_PAID');
    assert.equal(depositState({ ...deposit, paid: 300, due: 0 }), 'PAID');
    assert.equal(depositState({ ...deposit, payable: false }), 'CLOSED');
    assert.equal(depositState({ ...deposit, paid: 300, due: 0, payable: false, toRefund: 300 }), 'TO_REFUND');
});

run('quotes are valid for 30 days until the company picks its own number', () => {
    assert.equal(normalizeCompanySettings({}).quoting.validityDays, 30);
    assert.equal(normalizeCompanySettings({ quoting: { validityDays: 14 } }).quoting.validityDays, 14);
});

run('links from before the website moved into the app still open the app', () => {
    assert.equal(appPath('/'), '/home');
    assert.equal(appPath('/?job=a%2Fb'), homeJobPath('a/b'));
    for (const url of ['/home?job=1', '/jobs/1', '/my-schedule']) assert.equal(appPath(url), url);
});

run('the installed app opens on the signed-in home and keeps its identity', () => {
    const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));
    assert.equal(manifest.start_url, '/home');
    assert.equal(manifest.id, '/');
});

run('the website shows the agreed prices', () => {
    assert.deepEqual(plans.map((p) => [p.name, p.price, p.users]), [['Solo', 349, '1 user'], ['Team', 999, 'Up to 5 users'], ['Crew', 2499, 'Up to 15 users']]);
});
