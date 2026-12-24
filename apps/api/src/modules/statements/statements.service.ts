import { invoiceOfCustomer, paymentOfCustomer } from '../invoices/of-customer';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { emailService } from '../../services/notifications/email.service';
import { statementPdfService } from './statement-pdf.service';
import { moneyFormatter } from '../../services/notifications/notification.service';
import { quoteRef } from '../../utils/doc-numbers';
import { endOfDayInTimeZone, getCompanyTimezone, startOfDayInTimeZone } from '../../utils/timezone';

// Drafts were never issued and voids are cancelled: neither is owed.
const RECEIVABLE = { notIn: ['DRAFT', 'VOID'] as ('DRAFT' | 'VOID')[] };
/**
 * Money on a draft shows once that invoice does, so it can't look like a credit nobody explains.
 * A deposit names its quote, so it shows from the day it was received.
 */
const receivedFrom = (customerId: string) =>
    paymentOfCustomer(customerId, { ...invoiceOfCustomer(customerId), status: { not: 'DRAFT' } });
const CREDITED = { in: ['ISSUED', 'APPLIED'] as ('ISSUED' | 'APPLIED')[] };

/** Whole local days in the company's timezone, so invoices issued on the end date count. */
const statementPeriod = async (companyId: string, periodStart: Date, periodEnd: Date) => {
    const tz = await getCompanyTimezone(companyId);
    return { start: startOfDayInTimeZone(periodStart, tz), end: endOfDayInTimeZone(periodEnd, tz) };
};

/**
 * Gather the statement figures and line detail for one customer over a period.
 * Shared by build (which persists a summary row) and detail/render (which
 * recomputes the same lines on demand for a stored statement).
 */
const gatherStatement = async (
    companyId: string,
    customerId: string,
    periodStart: Date,
    periodEnd: Date
) => {
    const { start, end } = await statementPeriod(companyId, periodStart, periodEnd);
    const inPeriod = { gte: start, lte: end };

    // Opening balance = invoices totalled before the period, less payments and credits before it, plus refunds.
    const priorInvoices = await prisma.invoice.findMany({
        where: { companyId, deletedAt: null, status: RECEIVABLE, createdAt: { lt: start }, job: { customerId } },
        select: { total: true },
    });
    const priorPayments = await prisma.payment.findMany({
        where: { companyId, status: 'SUCCEEDED', paidAt: { lt: start }, ...receivedFrom(customerId) },
        select: { amount: true },
    });
    const priorCredits = await prisma.creditNote.findMany({
        where: { companyId, customerId, status: CREDITED, createdAt: { lt: start } },
        select: { total: true },
    });
    const priorRefunds = await prisma.refund.findMany({
        where: { companyId, customerId, refundedAt: { lt: start } },
        select: { amount: true },
    });
    const openingBalance = priorInvoices.reduce((s, i) => s + Number(i.total), 0)
        - priorPayments.reduce((s, p) => s + Number(p.amount), 0)
        - priorCredits.reduce((s, c) => s + Number(c.total), 0)
        + priorRefunds.reduce((s, r) => s + Number(r.amount), 0);

    const invoices = await prisma.invoice.findMany({
        where: { companyId, deletedAt: null, status: RECEIVABLE, createdAt: inPeriod, job: { customerId } },
        orderBy: { createdAt: 'asc' },
        select: {
            id: true, invoiceNumber: true, total: true, balance: true, dueDate: true, createdAt: true, status: true,
        },
    });
    const payments = await prisma.payment.findMany({
        where: { companyId, status: 'SUCCEEDED', paidAt: inPeriod, ...receivedFrom(customerId) },
        orderBy: { paidAt: 'asc' },
        select: {
            id: true, amount: true, method: true, paidAt: true, createdAt: true, invoiceId: true,
            estimate: { select: { id: true, number: true } },
        },
    });
    const credits = await prisma.creditNote.findMany({
        where: { companyId, customerId, status: CREDITED, createdAt: inPeriod },
        select: { id: true, number: true, total: true, createdAt: true, status: true },
    });

    const refunds = await prisma.refund.findMany({
        where: { companyId, customerId, refundedAt: inPeriod },
        orderBy: { refundedAt: 'asc' },
        select: { id: true, amount: true, method: true, refundedAt: true, invoiceId: true },
    });

    const invoicedTotal = invoices.reduce((s, i) => s + Number(i.total), 0);
    // Net of refunds, so opening + invoiced - payments - credits still equals closing.
    const paymentsTotal = payments.reduce((s, p) => s + Number(p.amount), 0)
        - refunds.reduce((s, r) => s + Number(r.amount), 0);
    const creditsTotal = credits.reduce((s, c) => s + Number(c.total), 0);
    const closingBalance = openingBalance + invoicedTotal - paymentsTotal - creditsTotal;

    return {
        periodStart: start,
        periodEnd: end,
        openingBalance,
        invoicedTotal,
        paymentsTotal,
        creditsTotal,
        closingBalance,
        lines: {
            invoices,
            payments: payments.map(({ estimate, ...p }) => ({ ...p, depositQuote: estimate ? quoteRef(estimate) : null })),
            credits,
            refunds,
        },
    };
};

export const statementsService = {
    /**
     * Build a customer statement for a period (no PDF — we return data;
     * the client renders a printable HTML statement from it).
     */
    build: async (
        companyId: string,
        customerId: string,
        periodStart: Date,
        periodEnd: Date
    ) => {
        const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId } });
        if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);

        const figures = await gatherStatement(companyId, customerId, periodStart, periodEnd);

        const statement = await prisma.customerStatement.create({
            data: {
                companyId,
                customerId,
                periodStart: figures.periodStart,
                periodEnd: figures.periodEnd,
                openingBalance: figures.openingBalance,
                invoicedTotal: figures.invoicedTotal,
                paymentsTotal: figures.paymentsTotal,
                creditsTotal: figures.creditsTotal,
                closingBalance: figures.closingBalance,
            },
        });

        return { statement, customer, ...figures };
    },

    /**
     * Full statement for viewing/printing: the stored summary row plus the line
     * detail recomputed for its period, so the client can render a clean
     * printable HTML statement (no PDF library in use).
     */
    detail: async (companyId: string, statementId: string) => {
        const statement = await prisma.customerStatement.findFirst({
            where: { id: statementId, companyId },
            include: { customer: true },
        });
        if (!statement) throw new AppError('Statement not found', StatusCodes.NOT_FOUND);
        const figures = await gatherStatement(
            companyId,
            statement.customerId,
            new Date(statement.periodStart),
            new Date(statement.periodEnd)
        );
        return { statement, customer: (statement as any).customer, ...figures };
    },

    /**
     * Customers that currently carry an outstanding balance — the month-end
     * "statement run" worklist. Receivables = non-void, non-draft invoices with
     * a remaining balance, grouped by the job's customer.
     */
    customersWithBalance: async (companyId: string) => {
        const invoices = await prisma.invoice.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: { notIn: ['VOID', 'DRAFT'] },
                balance: { gt: 0 },
            },
            select: {
                balance: true,
                job: { select: { customerId: true, customer: { select: { id: true, name: true } } } },
            },
        });

        const byCustomer = new Map<string, { customerId: string; name: string; balance: number }>();
        for (const inv of invoices as any[]) {
            const customerId = inv.job?.customerId ?? inv.job?.customer?.id;
            if (!customerId) continue;
            const name = inv.job?.customer?.name ?? 'Customer';
            const entry = byCustomer.get(customerId) ?? { customerId, name, balance: 0 };
            entry.balance += Number(inv.balance);
            byCustomer.set(customerId, entry);
        }

        return [...byCustomer.values()]
            .filter((c) => c.balance > 0)
            .sort((a, b) => b.balance - a.balance);
    },

    email: async (companyId: string, statementId: string) => {
        const s = await prisma.customerStatement.findFirst({
            where: { id: statementId, companyId },
            include: { customer: true },
        });
        if (!s) throw new AppError('Statement not found', StatusCodes.NOT_FOUND);
        if (!s.customer.email) throw new AppError('Customer has no email', StatusCodes.BAD_REQUEST);
        const { buffer, filename } = await statementPdfService.render(
            companyId,
            await statementsService.detail(companyId, statementId),
        );
        const body = `Hi ${s.customer.name},

Please find your statement of account attached.
Closing balance: ${moneyFormatter('ZAR')(s.closingBalance)}

If anything looks wrong, just reply to this email.`;
        const result = await emailService.sendRawWithAttachments(
            s.customer.email,
            'Statement of account',
            body,
            [{ filename, content: buffer, contentType: 'application/pdf' }],
            companyId,
        );
        if (!result?.ok) throw new AppError('The statement email could not be sent', StatusCodes.BAD_GATEWAY);
        await prisma.customerStatement.update({ where: { id: s.id }, data: { emailedAt: new Date() } });
    },

    /** Statement as a PDF with letterhead, banking details and aging. */
    pdf: async (companyId: string, statementId: string) =>
        statementPdfService.render(companyId, (await statementsService.detail(companyId, statementId)) as any),

    list: (companyId: string, customerId?: string) =>
        prisma.customerStatement.findMany({
            where: { companyId, ...(customerId && { customerId }) },
            include: { customer: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 100,
        }),
};
