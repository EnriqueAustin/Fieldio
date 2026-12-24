// Client-side parsing of pasted bank-statement lines / uploaded CSV into
// { date, amount, reference } rows for the bulk EFT matcher.
//
// Bank exports vary wildly (FNB/Standard Bank/ABSA/Nedbank CSVs, or lines
// pasted straight from internet banking). A header row decides the columns when
// there is one. Without it the transaction amount is the first money value on
// the line: banks print the running balance after it.

export interface StatementLine {
    date?: string;
    amount: number;
    reference?: string;
}

const DATE_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$|^\d{1,2}[-/]\d{1,2}[-/]\d{4}$|^20\d{6}$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A bank's date as yyyy-mm-dd (day first unless the year leads), or undefined when it isn't a full, real date. */
export function statementDate(raw: string | undefined): string | undefined {
    const t = raw?.trim() ?? "";
    const yearFirst = /^(\d{4})[-/]?(\d{1,2})[-/]?(\d{1,2})$/.exec(t);
    const dayFirst = /^(\d{1,2})[-/ ](\d{1,2}|[a-z]{3,9})[-/ ](\d{4})$/i.exec(t);
    const parts = yearFirst ? yearFirst.slice(1) : dayFirst ? dayFirst.slice(1).reverse() : null;
    if (!parts) return undefined;
    const [y, m, d] = parts;
    const month = /\d/.test(m) ? Number(m) : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
    const date = new Date(Date.UTC(Number(y), month - 1, Number(d)));
    const real = month >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(d);
    return real ? date.toISOString().slice(0, 10) : undefined;
}

const HAS_CENTS = /[.,]\d{2}\D*$/;

/** Signed value of "1 234,56", "1,234.56", "R 1234.56", "(120.00)", "500.00Cr" or "80.00-"; null when not money. */
function parseMoney(token: string): number | null {
    let t = token.trim();
    const debit = /^\(.*\)$/.test(t) || /^-|^R\s?-|-$|dr\.?$/i.test(t);
    t = t.replace(/(cr|dr)\.?$/i, "").replace(/[()\s+-]/g, "").replace(/^R/i, "");
    if (!t) return null;
    if (t.lastIndexOf(",") > t.lastIndexOf(".")) {
        t = /,\d{3}$/.test(t) ? t.replace(/,/g, "") : t.replace(/\./g, "").replace(",", ".");
    } else {
        t = t.replace(/,/g, "");
    }
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
    return debit ? -Number(t) : Number(t);
}

const COMMA_INSIDE_NUMBER = /(\d),(?=\d{3}(?!\d)|\d{2}(?![\d/-]))/g;

/** Splits on commas, keeping quoted cells whole and rejoining an unquoted "2,205.11" or "1150,00". */
function splitCommas(raw: string): string[] {
    const cells = raw.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? [];
    const out: string[] = [];
    for (const cell of cells.slice(0, raw.endsWith(",") ? undefined : -1)) {
        const text = cell.replace(/,$/, "");
        const prev = out[out.length - 1];
        const thousands = /^\d{3}(\.\d{2})?$/.test(text) && /^[-+(R\s]*\d{1,3}(,\d{3})*$/i.test(prev ?? "") && (/\./.test(text) || /,/.test(prev));
        const cents = /^\d{2}$/.test(text) && /^[-+(R\s]*\d+$/i.test(prev ?? "");
        if (prev !== undefined && (thousands || cents)) out[out.length - 1] = `${prev},${text}`;
        else out.push(text);
    }
    return out.map((c) => c.trim().replace(/^"|"$/g, "").replace(/""/g, '"').trim());
}

/** Plain pasted words, with "1 000.00" and "R 500.00" put back together. */
const splitWords = (raw: string): string[] =>
    raw
        .replace(/(^|\s)(-?R)\s+(?=\d)/gi, "$1$2")
        .replace(/(?<![\S])(-?R?\d{1,3}(?: \d{3})+[.,]\d{2})(?!\d)/gi, (m) => m.replace(/ /g, "\u00a0"))
        .split(/[ \t]+/)
        .filter(Boolean);

function splitLine(raw: string): string[] {
    if (raw.includes("\t")) return raw.split("\t").map((c) => c.trim());
    if (raw.includes(";")) return raw.split(";").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (raw.replace(COMMA_INSIDE_NUMBER, "$1").includes(",")) return splitCommas(raw);
    if (/\S\s{2,}\S/.test(raw)) return raw.split(/\s{2,}/).map((c) => c.trim());
    return splitWords(raw);
}

interface Columns {
    width: number;
    date: number;
    credit: number;
    amount: number;
    text: number[];
}

function readHeader(raw: string): Columns | null {
    if (/\d/.test(raw)) return null;
    const names = splitLine(raw).map((n) => n.toLowerCase());
    const isBalance = (n: string) => /balance/.test(n);
    const credit = names.findIndex((n) => !isBalance(n) && /credit|money in|paid in|deposit/.test(n));
    const amount = names.findIndex((n) => !isBalance(n) && /amount|value/.test(n) && !/debit/.test(n));
    if (names.length < 2 || (credit < 0 && amount < 0)) return null;
    const text = names.flatMap((n, i) => (/desc|ref|detail|narrat|particular|statement|name/.test(n) ? [i] : []));
    return { width: names.length, date: names.findIndex((n) => /date/.test(n)), credit, amount, text };
}

function readByColumns(cells: string[], cols: Columns): StatementLine | null {
    const amount = parseMoney(cells[cols.credit >= 0 ? cols.credit : cols.amount] ?? "");
    if (!amount || amount < 0) return null;
    return {
        date: cells[cols.date] || undefined,
        amount,
        reference: cols.text.map((i) => cells[i]).filter(Boolean).join(" ") || undefined,
    };
}

function readByPosition(all: string[], delimited: boolean): StatementLine | null {
    const cells = all.filter(Boolean);
    const dateAt = cells.findIndex((c) => DATE_RE.test(c));
    const numbers = cells.flatMap((c, i) => {
        const value = i === dateAt ? null : parseMoney(c);
        return value ? [{ i, value, cents: HAS_CENTS.test(c) }] : [];
    });
    const money = numbers.filter((n) => n.cents);
    // Whole numbers among loose words may be a reference, so there the last one is the amount.
    const pick = money[0] ?? (delimited ? numbers[0] : numbers[numbers.length - 1]);
    if (!pick || pick.value < 0) return null;
    const drop = new Set([dateAt, pick.i, ...money.map((n) => n.i)]);
    return {
        date: dateAt >= 0 ? cells[dateAt] : undefined,
        amount: pick.value,
        reference: cells.filter((_, i) => !drop.has(i)).join(" ") || undefined,
    };
}

export function parseStatementText(text: string): { lines: StatementLine[]; skipped: number } {
    const lines: StatementLine[] = [];
    let skipped = 0;
    let columns: Columns | null = null;

    const rows = text.replace(/^\ufeff/, "").split(/\r?\n/).filter((l) => l.trim());
    for (const [i, row] of rows.entries()) {
        const header = readHeader(row);
        if (header) {
            columns = header;
            continue;
        }
        if (i === 0 && !/\d/.test(row)) continue;
        const cells = splitLine(row);
        const line =
            columns && cells.length === columns.width
                ? readByColumns(cells, columns)
                : readByPosition(cells, /[\t;,]/.test(row.replace(COMMA_INSIDE_NUMBER, "$1")));
        if (line) lines.push(line);
        else skipped++;
    }

    return { lines, skipped };
}
