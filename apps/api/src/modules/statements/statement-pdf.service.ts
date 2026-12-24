import PDFDocument from 'pdfkit';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { normalizeCompanySettings } from '../company/company-settings';
import { supplierChargesVat } from '../invoices/invoices.service';
import { fmtDate, fmtMoney, resolveSupplierAddress } from '../invoices/invoice-pdf.service';
import { drawLetterhead, PAGE_LEFT, PAGE_RIGHT } from '../invoices/pdf-letterhead';
import { AGING_BUCKETS, summarizeAging } from '../invoices/aging';
import { resolveTimeZone } from '../../utils/timezone';
import { localDateString } from '../../utils/local-date';

const DAY_MS = 86_400_000;
const BUCKET_LABELS: Record<(typeof AGING_BUCKETS)[number], string> = {
    current: 'Current',
    d1_30: '1-30 days',
    d31_60: '31-60 days',
    d61_90: '61-90 days',
    d90_plus: '90+ days',
};

// The shape statementsService.detail returns (only what the PDF reads).
export interface StatementDetail {
    customer: { id: string; name: string; email: string | null; phone: string | null; vatNumber?: string | null };
    periodStart: Date;
    periodEnd: Date;
    openingBalance: number;
    invoicedTotal: number;
    paymentsTotal: number;
    creditsTotal: number;
    closingBalance: number;
    lines: {
        invoices: Array<{ invoiceNumber: string | null; total: unknown; balance: unknown; dueDate: Date | null; createdAt: Date }>;
        payments: Array<{ amount: unknown; method: string; paidAt: Date; depositQuote?: string | null }>;
        credits: Array<{ number: string | null; total: unknown; createdAt: Date }>;
        refunds: Array<{ amount: unknown; method: string; refundedAt: Date }>;
    };
}

interface OpenInvoice {
    balance: number;
    dueDate: Date | null;
    customer: { id: string; name: string; phone: string | null; email: string | null };
}

const buildStatementPdf = (
    data: StatementDetail,
    openInvoices: OpenInvoice[],
    settings: any,
    supplierName: string,
    supplierAddress: string | null,
): Promise<Buffer> =>
    new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });
        doc.on('data', (c) => chunks.push(c as Buffer));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const currency = settings.regional?.currency ?? 'ZAR';
        const locale = settings.regional?.locale ?? 'en-ZA';
        const tz = resolveTimeZone(settings.regional?.timezone);
        const money = (n: number) => fmtMoney(n, locale, currency);
        const date = (d: Date | null | undefined) => fmtDate(d, tz, locale);
        const now = new Date();

        const taxNumber = settings.billing?.taxNumber || null;
        const ruleY = drawLetterhead(doc, {
            settings,
            supplierName,
            supplierAddress,
            supplierReg: settings.billing?.companyRegistrationNumber || null,
            vatNumber: supplierChargesVat(taxNumber) ? taxNumber : null,
            title: 'Statement of Account',
            meta: [`Statement date: ${date(now)}`, `Period: ${date(data.periodStart)} to ${date(data.periodEnd)}`],
        });

        doc.y = ruleY + 12;
        doc.fontSize(9).fillColor('#64748b').text('STATEMENT FOR', PAGE_LEFT, doc.y);
        doc.moveDown(0.2);
        doc.fontSize(11).fillColor('#0f172a').text(data.customer.name);
        if (data.customer.vatNumber) doc.fontSize(10).fillColor('#475569').text(`VAT no: ${data.customer.vatNumber}`);
        doc.moveDown(1);

        // Transactions in day order with a running balance. A payment may carry only a date, so within a
        // day the listed order stands: invoices, then payments, refunds and credits.
        const entries = [
            ...data.lines.invoices.map((i) => ({
                at: i.createdAt,
                label: `Invoice ${i.invoiceNumber ?? ''}`.trim(),
                due: i.dueDate,
                overdueDays:
                    Number(i.balance) > 0 && i.dueDate && i.dueDate < now
                        ? Math.floor((now.getTime() - i.dueDate.getTime()) / DAY_MS)
                        : 0,
                debit: Number(i.total),
                credit: 0,
            })),
            ...data.lines.payments.map((p) => ({
                at: p.paidAt,
                label: `${p.depositQuote ? `Deposit received, quote ${p.depositQuote}` : 'Payment received'} (${String(p.method).toLowerCase()})`,
                due: null as Date | null,
                overdueDays: 0,
                debit: 0,
                credit: Number(p.amount),
            })),
            ...data.lines.refunds.map((r) => ({
                at: r.refundedAt,
                label: `Refund (${String(r.method).toLowerCase()})`,
                due: null as Date | null,
                overdueDays: 0,
                debit: Number(r.amount),
                credit: 0,
            })),
            ...data.lines.credits.map((c) => ({
                at: c.createdAt,
                label: `Credit note ${c.number ?? ''}`.trim(),
                due: null as Date | null,
                overdueDays: 0,
                debit: 0,
                credit: Number(c.total),
            })),
        ].sort((a, b) => localDateString(new Date(a.at), tz).localeCompare(localDateString(new Date(b.at), tz)));

        const cols = { date: PAGE_LEFT, doc: 120, due: 275, over: 335, debit: 380, credit: 440, bal: 490 };
        const tableHeader = () => {
            const y = doc.y;
            doc.fontSize(8).fillColor('#64748b')
                .text('Date', cols.date, y, { width: 65 })
                .text('Transaction', cols.doc, y, { width: 150 })
                .text('Due', cols.due, y, { width: 55 })
                .text('Days late', cols.over, y, { width: 40, align: 'right' })
                .text('Charges', cols.debit, y, { width: 55, align: 'right' })
                .text('Credits', cols.credit, y, { width: 50, align: 'right' })
                .text('Balance', cols.bal, y, { width: 55, align: 'right' });
            doc.moveDown(0.5);
            doc.moveTo(PAGE_LEFT, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
            doc.moveDown(0.3);
        };
        tableHeader();

        let running = data.openingBalance;
        const row = (cells: { date: string; label: string; due: string; over: string; debit: string; credit: string; bal: string }, bold = false) => {
            if (doc.y > 740) {
                doc.addPage();
                tableHeader();
            }
            const y = doc.y;
            doc.fontSize(8.5).fillColor(bold ? '#0f172a' : '#334155');
            doc.text(cells.date, cols.date, y, { width: 65 });
            doc.text(cells.label, cols.doc, y, { width: 150 });
            doc.text(cells.due, cols.due, y, { width: 55 });
            doc.text(cells.over, cols.over, y, { width: 40, align: 'right' });
            doc.text(cells.debit, cols.debit, y, { width: 55, align: 'right' });
            doc.text(cells.credit, cols.credit, y, { width: 50, align: 'right' });
            doc.text(cells.bal, cols.bal, y, { width: 55, align: 'right' });
            doc.y = Math.max(doc.y, y + 12);
            doc.moveDown(0.25);
        };
        row({ date: date(data.periodStart), label: 'Opening balance', due: '', over: '', debit: '', credit: '', bal: money(running) }, true);
        for (const e of entries) {
            running += e.debit - e.credit;
            row({
                date: date(e.at),
                label: e.label,
                due: e.due ? date(e.due) : '',
                over: e.overdueDays ? String(e.overdueDays) : '',
                debit: e.debit ? money(e.debit) : '',
                credit: e.credit ? money(e.credit) : '',
                bal: money(running),
            });
        }
        doc.moveTo(PAGE_LEFT, doc.y).lineTo(PAGE_RIGHT, doc.y).strokeColor('#e2e8f0').stroke();
        doc.moveDown(0.4);
        row({ date: '', label: 'Closing balance', due: '', over: '', debit: '', credit: '', bal: money(data.closingBalance) }, true);

        // Keep the aging and banking blocks together on one page.
        if (doc.y > 560) doc.addPage();
        doc.moveDown(1);
        doc.fontSize(11).fillColor('#0f172a').text('Amount outstanding by age', PAGE_LEFT, doc.y);
        doc.moveDown(0.4);
        const aging = summarizeAging(openInvoices, now);
        const bucketW = 99;
        const agingY = doc.y;
        AGING_BUCKETS.forEach((b, i) => {
            const x = PAGE_LEFT + i * bucketW;
            doc.fontSize(8).fillColor('#64748b').text(BUCKET_LABELS[b], x, agingY, { width: bucketW - 6, align: 'right' });
            doc.fontSize(10).fillColor('#0f172a').text(money(aging.totals[b]), x, agingY + 12, { width: bucketW - 6, align: 'right' });
        });
        doc.y = agingY + 34;

        const eft = settings.billing?.eftDetails ?? {};
        const hasBank = eft.bankName || eft.accountNumber;
        if (hasBank) {
            doc.moveDown(1);
            doc.fontSize(11).fillColor('#0f172a').text('Banking details (EFT)', PAGE_LEFT, doc.y);
            doc.moveDown(0.2);
            doc.fontSize(9).fillColor('#475569');
            if (eft.bankName) doc.text(`Bank: ${eft.bankName}`);
            if (eft.accountName) doc.text(`Account name: ${eft.accountName}`);
            if (eft.accountNumber) doc.text(`Account number: ${eft.accountNumber}`);
            if (eft.branchCode) doc.text(`Branch code: ${eft.branchCode}`);
            if (eft.accountType) doc.text(`Account type: ${eft.accountType}`);
            doc.text('Please use the invoice number as your payment reference.');
            if (eft.paymentInstructions) {
                doc.moveDown(0.2);
                doc.fontSize(8).fillColor('#94a3b8').text(String(eft.paymentInstructions), { width: 495 });
            }
        }

        doc.end();
    });

export const statementPdfService = {
    render: async (companyId: string, data: StatementDetail) => {
        const company = await prisma.company.findFirst({ where: { id: companyId }, select: { name: true, settings: true } });
        if (!company) throw new AppError('Company not found', StatusCodes.NOT_FOUND);
        const settings = normalizeCompanySettings(company.settings);

        const open = await prisma.invoice.findMany({
            where: {
                companyId,
                deletedAt: null,
                voidedAt: null,
                status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] },
                balance: { gt: 0 },
                job: { customerId: data.customer.id },
            },
            select: { balance: true, dueDate: true },
        });
        const customer = { id: data.customer.id, name: data.customer.name, phone: data.customer.phone, email: data.customer.email };
        const openInvoices = open.map((i) => ({ balance: Number(i.balance), dueDate: i.dueDate, customer }));

        const supplierName = company.name;
        const buffer = await buildStatementPdf(
            data,
            openInvoices,
            settings,
            supplierName,
            await resolveSupplierAddress({ companyId }, settings),
        );
        return { buffer, filename: `Statement-${data.customer.name.replace(/[^A-Za-z0-9]+/g, '-')}.pdf` };
    },
};
