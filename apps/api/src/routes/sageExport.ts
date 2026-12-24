import { Router, Request, Response } from 'express';
import { csvText } from '../utils/csv';
import crypto from 'crypto';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { AppError } from '../middleware/error';
import { dateInput, toZonedInstant } from '../utils/date-range';
import { getCompanyTimezone } from '../utils/timezone';
import { quoteRef } from '../utils/doc-numbers';
import { localDateString } from '../utils/local-date';
import { round2, supplierChargesVat } from '../modules/invoices/invoices.service';
import { loadJobCostings } from '../modules/analytics/job-costing';
import { discountLine } from '../modules/discounts/discount';

export const sageExportRouter = Router();

sageExportRouter.use(requireUser);
sageExportRouter.use(restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'));

// Parse a comma-separated `ids` query param into a de-duplicated string list.
const parseIds = (raw: unknown): string[] | null => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length ? Array.from(new Set(ids)) : null;
};

const csvDate = (d: Date | null | undefined, tz: string) => (d ? localDateString(d, tz) : '');
const money = (n: number) => round2(n).toFixed(2);

const exportQuerySchema = z.object({
    from: dateInput.optional(),
    to: dateInput.optional(),
    ids: z.string().optional(),
    markExported: z.enum(['true', 'false', '1', '0']).optional(),
});

/** Validated range in the company's timezone; a date-only `to` covers the whole day. */
const parseExportQuery = async (query: unknown, companyId: string) => {
    const q = exportQuerySchema.parse(query ?? {});
    const tz = await getCompanyTimezone(companyId);
    const from = q.from ? toZonedInstant(q.from, tz, false) : undefined;
    const to = q.to ? toZonedInstant(q.to, tz, true) : undefined;
    if (from && to && from.getTime() > to.getTime()) {
        throw new AppError('`from` must be on or before `to`', StatusCodes.BAD_REQUEST);
    }
    const range = from || to ? { ...(from && { gte: from }), ...(to && { lte: to }) } : undefined;
    return {
        tz,
        range,
        ids: parseIds(q.ids),
        markExported: q.markExported === 'true' || q.markExported === '1',
    };
};

/**
 * Sage tax types: S = standard rate, Z = zero-rated (VAT-registered supplier,
 * 0% on the document), N = no VAT (supplier not VAT-registered). VAT is set per
 * document in Fieldio, so every line of a document carries the same code.
 */
const taxType = (taxRate: number, vatRegistered: boolean) => {
    if (!vatRegistered) return 'N';
    return taxRate > 0 ? 'S' : 'Z';
};

type DocLine = { description: string; quantity: number; unitPrice: number; net: number };

type DiscountRow = ReturnType<typeof discountLine>;

/** A discount is a row of its own, so quantity x unit price still equals the net amount on every row. */
const docLines = (items: unknown, fallbackDescription: string, subtotal: number, discount: DiscountRow): DocLine[] => {
    const lines = Array.isArray(items)
        ? items.map((i: any) => {
            const quantity = Number(i?.quantity ?? 1) || 0;
            const unitPrice = Number(i?.unitPrice ?? 0) || 0;
            const net = i?.total != null ? Number(i.total) : quantity * unitPrice;
            return { description: String(i?.name ?? i?.description ?? ''), quantity, unitPrice, net: round2(net) };
        })
        : [];
    if (lines.length && discount) lines.push({ description: discount.name, quantity: 1, unitPrice: discount.unitPrice, net: discount.total });
    return lines.length ? lines : [{ description: fallbackDescription, quantity: 1, unitPrice: subtotal, net: round2(subtotal) }];
};

/** Lines rounded one by one can miss the document subtotal by a cent or two; the last charged line takes the difference. */
const settleRounding = (lines: DocLine[], subtotal: number): DocLine[] => {
    const diff = round2(subtotal - lines.reduce((s, l) => s + l.net, 0));
    if (diff === 0 || Math.abs(diff) > Math.max(2, lines.length) / 100) return lines;
    const last = lines.map((l) => l.net > 0).lastIndexOf(true);
    return lines.map((l, idx) => (idx === last ? { ...l, net: round2(l.net + diff) } : l));
};

/** Splits the document VAT over its lines; the last line absorbs the rounding so lines sum to the document. */
const allocateTax = (lines: DocLine[], docTax: number, rate: number) => {
    let allocated = 0;
    return lines.map((l, idx) => {
        const tax = idx === lines.length - 1 ? round2(docTax - allocated) : round2((l.net * rate) / 100);
        allocated = round2(allocated + tax);
        return { ...l, tax };
    });
};

type SageDoc = {
    type: 'INVOICE' | 'CREDIT_NOTE' | 'VOID_REVERSAL';
    number: string;
    date: Date;
    dueDate: Date | null;
    customerName: string;
    customerVatNumber: string | null;
    reference: string;
    items: unknown;
    discount: DiscountRow;
    description: string;
    subtotal: number;
    tax: number;
    taxRate: number;
    vatRegistered: boolean;
    sign: 1 | -1;
};

const docRows = (d: SageDoc, tz: string) => {
    const code = taxType(d.taxRate, d.vatRegistered);
    const lines = allocateTax(settleRounding(docLines(d.items, d.description, d.subtotal, d.discount), d.subtotal), d.tax, d.taxRate);
    return lines.map((l) =>
        [
            d.type,
            csvText(d.number),
            csvDate(d.date, tz),
            csvDate(d.dueDate, tz),
            csvText(d.customerName),
            csvText(d.customerVatNumber),
            csvText(d.reference),
            csvText(l.description),
            String(l.quantity),
            money(l.unitPrice),
            money(d.sign * l.net),
            code,
            Number(d.taxRate).toFixed(2),
            money(d.sign * l.tax),
            money(d.sign * (l.net + l.tax)),
        ].join(',')
    );
};

// Line-level layout for Sage Business Cloud Accounting customer document import:
// one row per line, credits and void reversals negative, TaxType S/Z/N (see taxType).
const SAGE_DOC_HEADER =
    'DocumentType,DocumentNumber,Date,DueDate,CustomerName,CustomerVatNumber,Reference,Description,Quantity,UnitPriceExcl,NetAmount,TaxType,TaxRate,TaxAmount,GrossAmount';

const stampInvoices = async (companyId: string, ids: string[]) => {
    if (ids.length === 0) return { exported: 0, exportBatchId: null as string | null };
    const exportBatchId = crypto.randomUUID();
    const result = await prisma.invoice.updateMany({
        where: { companyId, id: { in: ids }, deletedAt: null, status: { not: 'DRAFT' } },
        data: { exportedAt: new Date(), exportBatchId },
    });
    return { exported: result.count, exportBatchId };
};

/**
 * Invoices, credit notes and void reversals as Sage lines. DRAFTs are never
 * exported. A VOID that never reached Sage is left out; one already exported
 * gets a negative reversal dated when it was voided. Downloading does not mark
 * anything exported unless `markExported=true` is passed.
 */
sageExportRouter.get('/sage/invoices', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const { tz, range, ids, markExported } = await parseExportQuery(req.query, companyId);

    const invoiceSelect = {
        id: true, invoiceNumber: true, status: true, items: true, subtotal: true, tax: true, total: true,
        taxRate: true, taxNumber: true, customerName: true, customerVatNumber: true, paymentReference: true,
        dueDate: true, createdAt: true, voidedAt: true, exportedAt: true,
        discountType: true, discountValue: true, discountLabel: true, discountAmount: true,
        job: { select: { title: true, customer: { select: { name: true, vatNumber: true } } } },
    } as const;

    // An explicit selection (reconciliation re-export) takes precedence over the range.
    const inRange = await prisma.invoice.findMany({
        where: {
            companyId,
            deletedAt: null,
            status: { not: 'DRAFT' },
            ...(ids ? { id: { in: ids } } : range ? { createdAt: range } : {}),
        },
        select: invoiceSelect,
        orderBy: { createdAt: 'asc' },
    });
    // Invoices store no issue date, so one drafted before `from` and issued later
    // is caught up here: issued, never exported, created before the range.
    const catchUp = !ids && range?.gte
        ? await prisma.invoice.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: { notIn: ['DRAFT', 'VOID'] },
                exportedAt: null,
                createdAt: { lt: range.gte },
            },
            select: invoiceSelect,
            orderBy: { createdAt: 'asc' },
        })
        : [];
    const issued = [...catchUp, ...inRange];
    const reversals = await prisma.invoice.findMany({
        where: {
            companyId,
            deletedAt: null,
            status: 'VOID',
            exportedAt: { not: null },
            ...(ids ? { id: { in: ids } } : range ? { voidedAt: range } : {}),
        },
        select: invoiceSelect,
        orderBy: { voidedAt: 'asc' },
    });
    const creditSelect = {
        id: true, number: true, items: true, subtotal: true, tax: true, taxRate: true, reason: true,
        issuedAt: true, createdAt: true,
        customer: { select: { name: true, vatNumber: true } },
        invoice: { select: { invoiceNumber: true, taxNumber: true } },
    } as const;
    const creditStatus = { in: ['ISSUED', 'APPLIED'] as ('ISSUED' | 'APPLIED')[] };
    // Credit notes are dated on issue; rows without issuedAt fall back to createdAt.
    const credits = ids
        ? []
        : range
            ? [
                ...(await prisma.creditNote.findMany({ where: { companyId, status: creditStatus, issuedAt: range }, select: creditSelect })),
                ...(await prisma.creditNote.findMany({ where: { companyId, status: creditStatus, issuedAt: null, createdAt: range }, select: creditSelect })),
            ]
            : await prisma.creditNote.findMany({ where: { companyId, status: creditStatus }, select: creditSelect });

    const asInvoiceDoc = (inv: (typeof issued)[number], type: SageDoc['type'], sign: 1 | -1, date: Date): SageDoc => ({
        type,
        number: inv.invoiceNumber ?? inv.id,
        date,
        dueDate: type === 'INVOICE' ? inv.dueDate : null,
        customerName: inv.customerName ?? inv.job?.customer?.name ?? '',
        customerVatNumber: inv.customerVatNumber ?? inv.job?.customer?.vatNumber ?? null,
        reference: type === 'VOID_REVERSAL' ? `Void of ${inv.invoiceNumber ?? inv.id}` : inv.paymentReference ?? inv.invoiceNumber ?? '',
        items: inv.items,
        discount: discountLine(inv),
        description: inv.job?.title ?? '',
        subtotal: Number(inv.subtotal),
        tax: Number(inv.tax),
        taxRate: Number(inv.taxRate),
        vatRegistered: supplierChargesVat(inv.taxNumber),
        sign,
    });

    const docs: SageDoc[] = [
        // A void never exported is invisible to Sage, so it is left out entirely.
        ...issued
            .filter((inv) => inv.status !== 'VOID' || inv.exportedAt)
            .map((inv) => asInvoiceDoc(inv, 'INVOICE', 1, inv.createdAt)),
        ...reversals.map((inv) => asInvoiceDoc(inv, 'VOID_REVERSAL', -1, inv.voidedAt ?? inv.createdAt)),
        ...credits.map((cn): SageDoc => ({
            type: 'CREDIT_NOTE',
            number: cn.number ?? cn.id,
            date: cn.issuedAt ?? cn.createdAt,
            dueDate: null,
            customerName: cn.customer?.name ?? '',
            customerVatNumber: cn.customer?.vatNumber ?? null,
            reference: cn.invoice?.invoiceNumber ?? '',
            items: cn.items,
            // A credit note carries the discount as one of its own lines.
            discount: null,
            description: cn.reason ?? 'Credit note',
            subtotal: Number(cn.subtotal),
            tax: Number(cn.tax),
            taxRate: Number(cn.taxRate),
            // A credit note has no VAT number of its own: follow its invoice, else whether VAT was charged.
            vatRegistered: cn.invoice ? supplierChargesVat(cn.invoice.taxNumber) : Number(cn.tax) > 0,
            sign: -1,
        })),
    ];

    if (markExported) {
        await stampInvoices(companyId, issued.filter((i) => i.status !== 'VOID' || i.exportedAt).map((i) => i.id));
    }

    const csv = [SAGE_DOC_HEADER, ...docs.flatMap((d) => docRows(d, tz))].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sage-invoices-${localDateString(new Date(), tz)}.csv"`);
    res.status(StatusCodes.OK).send(csv);
}));

/** Explicit "mark as exported" for invoices the office has imported into Sage. */
sageExportRouter.post('/sage/invoices/mark-exported', catchAsync(async (req: Request, res: Response) => {
    const { ids } = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) }).parse(req.body ?? {});
    const result = await stampInvoices(req.user!.companyId, Array.from(new Set(ids)));
    res.status(StatusCodes.OK).json({ status: 'success', data: result });
}));

/**
 * Customer receipts for Sage: successful payments positive; a reversed payment
 * also gets a negative row dated when it was reversed, and each refund a negative
 * row dated when the money was handed back.
 */
sageExportRouter.get('/sage/payments', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const { tz, range } = await parseExportQuery(req.query, companyId);

    const paymentSelect = {
        id: true, amount: true, method: true, status: true, paidAt: true, updatedAt: true, metadata: true,
        invoice: { select: { invoiceNumber: true, paymentReference: true, customerName: true, job: { select: { customer: { select: { name: true } } } } } },
        estimate: { select: { id: true, number: true, customer: { select: { name: true } } } },
    } as const;
    const receipts = await prisma.payment.findMany({
        where: { companyId, status: { in: ['SUCCEEDED', 'REFUNDED'] }, ...(range ? { paidAt: range } : {}) },
        select: paymentSelect,
        orderBy: { paidAt: 'asc' },
    });
    const reversed = await prisma.payment.findMany({
        where: { companyId, status: 'REFUNDED', ...(range ? { updatedAt: range } : {}) },
        select: paymentSelect,
        orderBy: { updatedAt: 'asc' },
    });

    const refunds = await prisma.refund.findMany({
        where: { companyId, ...(range ? { refundedAt: range } : {}) },
        select: {
            amount: true, method: true, reference: true, refundedAt: true,
            customer: { select: { name: true } },
            invoice: { select: { invoiceNumber: true, customerName: true } },
            creditNote: { select: { number: true } },
            payment: { select: { estimate: { select: { id: true, number: true } } } },
        },
        orderBy: { refundedAt: 'asc' },
    });

    const reversedAt = (p: (typeof receipts)[number]) => {
        const meta = p.metadata as { reversedAt?: unknown; reversal?: { reversedAt?: unknown } } | null;
        const raw = meta?.reversal?.reversedAt ?? meta?.reversedAt;
        const d = typeof raw === 'string' ? new Date(raw) : null;
        return d && !Number.isNaN(d.getTime()) ? d : p.updatedAt;
    };
    // The office's bank reference (recorded with the payment) beats the invoice's EFT reference. A deposit
    // keeps its quote number as the reference after it is credited to an invoice.
    const paymentReference = (p: (typeof receipts)[number]) => {
        const meta = p.metadata as { reference?: unknown } | null;
        const own = typeof meta?.reference === 'string' ? meta.reference.trim() : '';
        if (p.estimate) return own ? `${quoteRef(p.estimate)} ${own}` : quoteRef(p.estimate);
        return own || (p.invoice?.paymentReference ?? p.invoice?.invoiceNumber ?? '');
    };
    const row = (p: (typeof receipts)[number], type: 'RECEIPT' | 'REVERSAL', date: Date, sign: 1 | -1) => [
        type,
        csvDate(date, tz),
        csvText(p.invoice?.customerName ?? p.invoice?.job?.customer?.name ?? p.estimate?.customer?.name ?? ''),
        csvText(p.invoice?.invoiceNumber),
        csvText(paymentReference(p)),
        p.method,
        money(sign * Number(p.amount)),
    ].join(',');

    const rows = [
        ...receipts.map((p) => row(p, 'RECEIPT', p.paidAt, 1)),
        ...reversed
            .filter((p) => !range || ((!range.gte || reversedAt(p) >= range.gte) && (!range.lte || reversedAt(p) <= range.lte)))
            .map((p) => row(p, 'REVERSAL', reversedAt(p), -1)),
        ...refunds.map((r) => [
            'REFUND',
            csvDate(r.refundedAt, tz),
            csvText(r.invoice?.customerName ?? r.customer?.name ?? ''),
            csvText(r.invoice?.invoiceNumber),
            csvText(r.reference ?? r.creditNote?.number ?? (r.payment?.estimate ? quoteRef(r.payment.estimate) : r.invoice?.invoiceNumber ?? '')),
            r.method,
            money(-Number(r.amount)),
        ].join(',')),
    ];

    const csv = ['Type,Date,CustomerName,InvoiceNumber,Reference,Method,Amount', ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sage-receipts-${localDateString(new Date(), tz)}.csv"`);
    res.status(StatusCodes.OK).send(csv);
}));

sageExportRouter.get('/sage/expenses', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const { tz, range, ids, markExported } = await parseExportQuery(req.query, companyId);

    const expenses = await prisma.expense.findMany({
        where: { companyId, ...(ids ? { id: { in: ids } } : range ? { date: range } : {}) },
        include: {
            job: {
                select: {
                    title: true,
                    customer: { select: { name: true } },
                },
            },
        },
        orderBy: { date: 'asc' },
    });

    if (markExported && expenses.length > 0) {
        await prisma.expense.updateMany({
            where: { companyId, id: { in: expenses.map((e) => e.id) } },
            data: { exportedAt: new Date(), exportBatchId: crypto.randomUUID() },
        });
    }

    // Storage URLs are private (and signed links expire), so only flag that a receipt exists.
    const header = 'Date,Description,Amount,Category,JobTitle,CustomerName,HasReceipt';
    const rows = expenses.map((exp) => [
        csvDate(exp.date, tz),
        csvText(exp.description),
        Number(exp.amount).toFixed(2),
        exp.category ?? 'OTHER',
        csvText(exp.job?.title),
        csvText(exp.job?.customer?.name),
        exp.receiptUrl ? 'Yes' : 'No',
    ].join(','));

    const csv = [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sage-expenses-${localDateString(new Date(), tz)}.csv"`);
    res.status(StatusCodes.OK).send(csv);
}));

sageExportRouter.get('/sage/customers', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;

    const customers = await prisma.customer.findMany({
        where: { companyId, deletedAt: null, status: { not: 'ARCHIVED' } },
        include: {
            properties: { take: 1, orderBy: { id: 'asc' } },
        },
        orderBy: { name: 'asc' },
    });

    const header = 'Name,Email,Phone,AddressLine1,AddressLine2,City,Province,PostalCode,Status,Notes';
    const rows = customers.map(c => {
        const p = c.properties[0];
        return [
            csvText(c.name),
            csvText(c.email),
            csvText(c.phone),
            csvText(p?.addressLine1),
            csvText(p?.addressLine2),
            csvText(p?.city),
            csvText(p?.state),
            csvText(p?.zip),
            c.status,
            csvText(c.notes),
        ].join(',');
    });

    const csv = [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sage-customers-${localDateString(new Date(), await getCompanyTimezone(companyId))}.csv"`);
    res.status(StatusCodes.OK).send(csv);
}));

sageExportRouter.get('/sage/job-costing', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const { tz, range } = await parseExportQuery(req.query, companyId);

    const where: any = { companyId, deletedAt: null, ...(range ? { createdAt: range } : {}) };

    const allJobs = await prisma.job.findMany({
        where,
        include: {
            customer: { select: { name: true } },
            lineItems: true,
            discount: true,
            expenses: true,
            invoice: { select: { total: true, status: true } },
        },
        orderBy: { createdAt: 'asc' },
    });
    // Same rule as the job-costing report: a voided invoice takes the job out of revenue and margin.
    const jobs = allJobs.filter((j) => j.invoice?.status !== 'VOID');

    const costings = await loadJobCostings(companyId, jobs);
    const header = 'JobTitle,CustomerName,Status,MaterialsCost,LaborRevenue,ServiceRevenue,TotalRevenue,Expenses,InvoiceTotal,InvoiceStatus,Margin,LabourCost,TotalCost,MarginPercent,CostingComplete';
    const rows = jobs.map(job => {
        const c = costings.get(job.id)!;
        const invoiceTotal = job.invoice ? Number(job.invoice.total) : 0;

        return [
            csvText(job.title),
            csvText(job.customer?.name),
            job.status,
            c.materialsCost.toFixed(2),
            c.laborRevenue.toFixed(2),
            c.serviceRevenue.toFixed(2),
            c.totalRevenue.toFixed(2),
            c.totalExpenses.toFixed(2),
            invoiceTotal.toFixed(2),
            job.invoice?.status ?? 'NO_INVOICE',
            c.margin.toFixed(2),
            c.labourCost.toFixed(2),
            c.totalCost.toFixed(2),
            c.marginPct === null ? '' : c.marginPct.toFixed(1),
            c.complete ? 'Yes' : 'No',
        ].join(',');
    });

    const csv = [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="sage-job-costing-${localDateString(new Date(), tz)}.csv"`);
    res.status(StatusCodes.OK).send(csv);
}));

// Small clock skew allowance: stamping exportedAt also bumps @updatedAt in the
// same write, so a just-exported invoice can show updatedAt a few ms after
// exportedAt. Only treat edits beyond this window as "modified since export".
const MODIFIED_TOLERANCE_MS = 2000;

/**
 * Sage reconciliation view (G-5): for a date range, bucket invoices into
 *   - notExported        → never included in a Sage export
 *   - clean              → exported and unchanged since
 *   - modifiedSinceExport→ edited after being exported (needs re-export)
 *   - paidAfterExport    → payment landed after the export (Sage AR is stale)
 * VOID/DRAFT invoices are excluded (nothing to reconcile).
 */
sageExportRouter.get('/sage/reconciliation', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const { range } = await parseExportQuery(req.query, companyId);

    const where: any = { companyId, deletedAt: null, status: { notIn: ['VOID', 'DRAFT'] }, ...(range ? { createdAt: range } : {}) };

    const invoices = await prisma.invoice.findMany({
        where,
        include: { job: { select: { title: true, customer: { select: { name: true } } } } },
        orderBy: { createdAt: 'asc' },
    });

    const view = (inv: (typeof invoices)[number]) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.job?.customer?.name ?? null,
        jobTitle: inv.job?.title ?? null,
        total: Number(inv.total),
        balance: Number(inv.balance),
        status: inv.status,
        createdAt: inv.createdAt,
        updatedAt: inv.updatedAt,
        exportedAt: inv.exportedAt,
        exportBatchId: inv.exportBatchId,
        paidAt: inv.paidAt,
        reconciledAt: inv.reconciledAt,
    });

    const notExported: any[] = [];
    const clean: any[] = [];
    const modifiedSinceExport: any[] = [];
    const paidAfterExport: any[] = [];

    // A payment can be dated before the export and still be typed in after it, so this goes by when it was recorded.
    const recorded = await prisma.payment.findMany({
        where: { companyId, status: 'SUCCEEDED', invoiceId: { in: invoices.filter((i) => i.exportedAt && i.paidAt).map((i) => i.id) } },
        select: { invoiceId: true, createdAt: true },
    });
    const lastRecorded = new Map<string, number>();
    for (const p of recorded) {
        lastRecorded.set(p.invoiceId!, Math.max(lastRecorded.get(p.invoiceId!) ?? 0, p.createdAt.getTime()));
    }

    for (const inv of invoices) {
        if (!inv.exportedAt) {
            notExported.push(view(inv));
            continue;
        }
        const exportedTime = inv.exportedAt.getTime();
        const paidAfter =
            inv.paidAt && Math.max(inv.paidAt.getTime(), lastRecorded.get(inv.id) ?? 0) > exportedTime + MODIFIED_TOLERANCE_MS;
        const modifiedAfter = inv.updatedAt.getTime() > exportedTime + MODIFIED_TOLERANCE_MS;
        if (paidAfter) {
            paidAfterExport.push(view(inv));
        } else if (modifiedAfter) {
            modifiedSinceExport.push(view(inv));
        } else {
            clean.push(view(inv));
        }
    }

    res.status(StatusCodes.OK).json({
        status: 'success',
        data: {
            summary: {
                total: invoices.length,
                notExported: notExported.length,
                clean: clean.length,
                modifiedSinceExport: modifiedSinceExport.length,
                paidAfterExport: paidAfterExport.length,
            },
            notExported,
            clean,
            modifiedSinceExport,
            paidAfterExport,
        },
    });
}));

/**
 * Mark selected invoices as reconciled (stamps reconciledAt). Lightweight
 * acknowledgement that the office has squared these against Sage — no heavy
 * ledger modelling, just a nullable timestamp.
 */
sageExportRouter.post('/sage/reconcile', catchAsync(async (req: Request, res: Response) => {
    const companyId = req.user!.companyId;
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((i) => typeof i === 'string')) {
        return res.status(StatusCodes.BAD_REQUEST).json({ status: 'fail', message: 'ids must be a non-empty string array' });
    }

    const result = await prisma.invoice.updateMany({
        where: { companyId, id: { in: ids as string[] }, deletedAt: null },
        data: { reconciledAt: new Date() },
    });

    res.status(StatusCodes.OK).json({ status: 'success', data: { reconciled: result.count } });
}));
