import { parseStatementText } from '../src/components/finance/statement-parser.ts';
import { createRequestKeys } from '../src/lib/request-key.ts';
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
