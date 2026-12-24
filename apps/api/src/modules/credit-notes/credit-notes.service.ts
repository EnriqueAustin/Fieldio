import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { assertOwned } from '../../utils/ownership';
import { round2, supplierChargesVat } from '../invoices/invoices.service';
import { normalizeCompanySettings } from '../company/company-settings';
import { fromCents, toCents } from '../payments/invoice-money';
import { emailService } from '../../services/notifications/email.service';
import { discountLine } from '../discounts/discount';
import { moneyFormatter } from '../../services/notifications/notification.service';
import { creditNotePdfService } from './credit-note-pdf.service';

// Credit notes carry their own gap-free series, mirroring how invoices are
// numbered: a configurable prefix + a zero-padded sequence. The next value is
// derived from the company's existing notes and the @@unique([companyId,
// number]) constraint rejects any race (we retry on a collision). A fully
// atomic Company.creditNoteSequence counter, like invoiceSequence, would need a
// schema migration — out of scope here.
const CN_PREFIX = 'CN';

const nextNumber = async (tx: Prisma.TransactionClient, companyId: string) => {
    const last = await tx.creditNote.findFirst({
        where: { companyId, number: { not: null } },
        orderBy: { number: 'desc' },
        select: { number: true },
    });
    const lastN = last?.number ? parseInt(last.number.replace(/\D/g, ''), 10) : 0;
    const next = (isNaN(lastN) ? 0 : lastN) + 1;
    return `${CN_PREFIX}-${String(next).padStart(5, '0')}`;
};

/** Rounding on invoices made before lines were rounded can put a full credit this far over. */
const ROUNDING_CENTS = 2;

/** Notes that already count against the invoice in the books, other than this one. */
const issuedExcept = (id: string): Prisma.CreditNoteWhereInput => ({ id: { not: id }, status: { in: ['ISSUED', 'APPLIED'] } });

type NoteItem = { name: string; description: string | null; quantity: number; unitPrice: number; total: number; type?: string };
type NoteLine = { quantity: number; unitPrice: number; total: number };

/**
 * Locks the invoice until the transaction ends, so two credit notes can't both pass the cap,
 * then works out how much of it other credit notes leave open.
 */
const lockForCredit = async (
    tx: Prisma.TransactionClient,
    companyId: string,
    invoiceId: string,
    counted: Prisma.CreditNoteWhereInput,
) => {
    await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} AND "companyId" = ${companyId} FOR UPDATE`;
    const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, companyId } });
    if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
    if (invoice.status === 'VOID') {
        throw new AppError('This invoice is void, so it can\'t be credited', StatusCodes.CONFLICT);
    }
    const others = await tx.creditNote.findMany({ where: { companyId, invoiceId, ...counted }, select: { total: true, status: true } });
    const creditedCents = others.reduce((sum, n) => sum + toCents(n.total), 0);
    // An applied note can't be voided any more.
    const canVoidOther = others.some((n) => n.status === 'DRAFT' || n.status === 'ISSUED');
    return { invoice, creditedCents, canVoidOther, openCents: Math.max(0, toCents(invoice.total) - creditedCents) };
};

const assertWithinInvoice = async (
    totalCents: number,
    { invoice, openCents, creditedCents, canVoidOther }: Awaited<ReturnType<typeof lockForCredit>>,
) => {
    if (totalCents <= openCents + (openCents > 0 ? ROUNDING_CENTS : 0)) return;
    const settings = normalizeCompanySettings(
        (await prisma.company.findFirst({ where: { id: invoice.companyId }, select: { settings: true } }))?.settings,
    );
    const money = moneyFormatter(settings.regional.currency);
    const number = invoice.invoiceNumber ?? 'This invoice';
    throw new AppError(
        openCents > 0 || creditedCents === 0
            ? `${number} is for ${money(invoice.total)}. At most ${money(fromCents(openCents))} can still be credited.`
            : canVoidOther
            ? `${number} is already credited in full. Void the other credit note first if this one should replace it.`
            : `${number} is already credited in full, and that credit has been applied, so it can't be credited again.`,
        StatusCodes.CONFLICT,
    );
};

/** The note repeats every line of the invoice, so it is meant as a credit for the whole amount. */
const mirrorsInvoice = (items: NoteLine[], taxRate: number, invoice: { items: unknown; taxRate: unknown }) => {
    const lines = Array.isArray(invoice.items) ? (invoice.items as Record<string, unknown>[]) : [];
    return (
        lines.length === items.length &&
        Number(invoice.taxRate) === taxRate &&
        lines.every((l, i) => Number(l?.quantity) === items[i].quantity && Number(l?.unitPrice) === items[i].unitPrice)
    );
};

/** Moves a rounding difference onto the last charged line, so the lines still add up to the subtotal. */
const absorbRounding = <T extends NoteLine>(items: T[], subtotal: number): T[] => {
    const diff = round2(subtotal - items.reduce((s, i) => s + i.total, 0));
    const last = items.map((i) => i.total > 0).lastIndexOf(true);
    return diff === 0 ? items : items.map((i, idx) => (idx === last ? { ...i, total: round2(i.total + diff) } : i));
};

export const creditNotesService = {
    list: (companyId: string, filter: { invoiceId?: string; customerId?: string } = {}) =>
        prisma.creditNote.findMany({
            where: {
                companyId,
                ...(filter.invoiceId ? { invoiceId: filter.invoiceId } : {}),
                ...(filter.customerId ? { customerId: filter.customerId } : {}),
            },
            include: { customer: { select: { id: true, name: true } }, invoice: { select: { id: true, invoiceNumber: true } }, refunds: { select: { id: true, amount: true, method: true, refundedAt: true } } },
            orderBy: { createdAt: 'desc' },
        }),

    get: (id: string, companyId: string) =>
        prisma.creditNote.findFirst({ where: { id, companyId }, include: { customer: true, invoice: true } }),

    create: async (
        companyId: string,
        input: {
            customerId: string;
            invoiceId?: string;
            reason?: string;
            items: Array<{ name: string; description?: string | null; quantity: number; unitPrice: number; type?: string }>;
            taxRate?: number;
            taxLabel?: string;
        }
    ) => {
        if (!input.customerId) throw new AppError('A customer is required', StatusCodes.BAD_REQUEST);
        const rawItems = Array.isArray(input.items) ? input.items : [];
        if (rawItems.length === 0) throw new AppError('At least one line item is required', StatusCodes.BAD_REQUEST);
        await assertOwned(companyId, { customerId: input.customerId, invoiceId: input.invoiceId });

        // Normalise lines and freeze each line total (same shape as invoice items).
        const items = rawItems.map((i) => {
            const quantity = Number(i.quantity) || 0;
            const unitPrice = Number(i.unitPrice) || 0;
            return {
                name: String(i.name ?? ''),
                description: i.description ?? null,
                quantity,
                unitPrice,
                total: round2(quantity * unitPrice),
                ...(i.type ? { type: i.type } : {}),
            };
        });
        const subtotal = round2(items.reduce((s, i) => s + i.total, 0));

        // VAT handling mirrors invoices: an explicit rate wins (e.g. the credited
        // invoice's rate when pre-filled from one); otherwise fall back to the
        // company's billing rate, and 0 when the supplier has no VAT number.
        let taxRate: number;
        let taxLabel = input.taxLabel;
        if (input.taxRate != null) {
            taxRate = Number(input.taxRate);
        } else {
            const company = await prisma.company.findFirst({
                where: { id: companyId },
                select: { settings: true },
            });
            const settings = normalizeCompanySettings((company as any)?.settings);
            taxRate = supplierChargesVat(settings.billing.taxNumber) ? settings.billing.taxRate : 0;
            taxLabel = taxLabel ?? settings.billing.taxLabel;
        }
        const tax = round2((subtotal * taxRate) / 100);
        const total = round2(subtotal + tax);
        if (!(total > 0)) throw new AppError('A credit note must be for more than zero', StatusCodes.BAD_REQUEST);

        // Gap-free numbering with a unique-constraint backstop: retry if a
        // concurrent note grabbed the same number first.
        for (let attempt = 0; ; attempt++) {
            try {
                return await prisma.$transaction(async (tx) => {
                    let money: { items: NoteItem[]; subtotal: number; tax: number; total: number } = { items, subtotal, tax, total };
                    if (input.invoiceId) {
                        const open = await lockForCredit(tx, companyId, input.invoiceId, { status: { not: 'VOID' } });
                        const wholeInvoice = open.creditedCents === 0 && mirrorsInvoice(items, taxRate, open.invoice);
                        if (!wholeInvoice) await assertWithinInvoice(toCents(total), open);
                        if (wholeInvoice) {
                            const invoiced = round2(Number(open.invoice.subtotal));
                            const discount = discountLine(open.invoice);
                            money = {
                                items: absorbRounding(discount ? [...items, discount] : items, invoiced),
                                subtotal: invoiced,
                                tax: round2(Number(open.invoice.tax)),
                                total: round2(Number(open.invoice.total)),
                            };
                            if (!(money.total > 0)) {
                                throw new AppError('This invoice came to nothing after its discount, so there is nothing to credit', StatusCodes.CONFLICT);
                            }
                        } else if (toCents(total) > open.openCents) {
                            const capped = fromCents(open.openCents);
                            const cappedTax = round2((capped * taxRate) / (100 + taxRate));
                            const cappedSubtotal = round2(capped - cappedTax);
                            money = {
                                items: absorbRounding(items, cappedSubtotal),
                                subtotal: cappedSubtotal,
                                tax: cappedTax,
                                total: capped,
                            };
                        }
                    }
                    return tx.creditNote.create({
                        data: {
                            companyId,
                            customerId: input.customerId,
                            invoiceId: input.invoiceId,
                            number: await nextNumber(tx, companyId),
                            status: 'DRAFT',
                            reason: input.reason,
                            items: money.items as any,
                            subtotal: money.subtotal,
                            tax: money.tax,
                            total: money.total,
                            taxLabel: taxLabel ?? 'VAT',
                            taxRate,
                        },
                    });
                });
            } catch (e: any) {
                if (e?.code === 'P2002' && attempt < 4) continue;
                throw e;
            }
        }
    },

    issue: async (id: string, companyId: string) => {
        const cn = await prisma.creditNote.findFirst({ where: { id, companyId } });
        if (!cn) throw new AppError('Credit note not found', StatusCodes.NOT_FOUND);
        return prisma.$transaction(async (tx) => {
            const { count } = await tx.creditNote.updateMany({
                where: { id, companyId, status: 'DRAFT' },
                data: { status: 'ISSUED', issuedAt: new Date() },
            });
            if (count === 0) throw new AppError('Only a draft credit note can be issued', StatusCodes.CONFLICT);
            if (cn.invoiceId) {
                await assertWithinInvoice(toCents(cn.total), await lockForCredit(tx, companyId, cn.invoiceId, issuedExcept(id)));
            }
            return tx.creditNote.findFirst({ where: { id, companyId } });
        });
    },

    /** Apply credit to an invoice (reduce balance + create payment record). */
    apply: async (id: string, companyId: string) => {
        const cn = await prisma.creditNote.findFirst({ where: { id, companyId } });
        if (!cn || !cn.invoiceId) throw new AppError('Credit note has no target invoice', StatusCodes.BAD_REQUEST);
        if (cn.status === 'APPLIED') throw new AppError('Already applied', StatusCodes.BAD_REQUEST);
        if (cn.status !== 'ISSUED') throw new AppError('Issue the credit note before applying it', StatusCodes.CONFLICT);

        return prisma.$transaction(async (tx) => {
            // Claiming the note first makes a second, simultaneous apply match nothing.
            const claimed = await tx.creditNote.updateMany({
                where: { id, companyId, status: 'ISSUED' },
                data: { status: 'APPLIED', appliedAt: new Date() },
            });
            if (claimed.count === 0) throw new AppError('Already applied', StatusCodes.CONFLICT);
            const open = await lockForCredit(tx, companyId, cn.invoiceId!, issuedExcept(id));
            await assertWithinInvoice(toCents(cn.total), open);
            const { invoice } = open;
            const newBalance = Math.max(0, round2(Number(invoice.balance) - Number(cn.total)));
            const fullyPaid = newBalance <= 0;
            const written = await tx.invoice.updateMany({
                where: { id: invoice.id, balance: invoice.balance },
                data: {
                    balance: newBalance,
                    status: fullyPaid && invoice.status !== 'DRAFT' ? 'PAID' : invoice.status,
                    paidAt: fullyPaid ? new Date() : invoice.paidAt,
                },
            });
            if (written.count === 0) throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
            return tx.creditNote.findFirst({ where: { id, companyId } });
        });
    },

    /** Email the credit note PDF to the customer. Drafts and voids are never sent. */
    send: async (id: string, companyId: string) => {
        const cn = await prisma.creditNote.findFirst({
            where: { id, companyId },
            include: { company: { select: { name: true } } },
        });
        if (!cn) throw new AppError('Credit note not found', StatusCodes.NOT_FOUND);
        if (cn.status === 'DRAFT' || cn.status === 'VOID') {
            throw new AppError('Issue the credit note before sending it', StatusCodes.BAD_REQUEST);
        }
        const { buffer, number, customerEmail, customerName } = await creditNotePdfService.render(id, companyId);
        if (!customerEmail) throw new AppError('Customer has no email address', StatusCodes.BAD_REQUEST);

        const result = await emailService.sendRawWithAttachments(
            customerEmail,
            `Credit note ${number} from ${(cn as any).company?.name ?? 'us'}`,
            `Hi ${customerName},\n\nPlease find credit note ${number} attached.\n\nIf you have any questions, just reply to this email.`,
            [{ filename: `${number}.pdf`, content: buffer, contentType: 'application/pdf' }],
            companyId,
        );
        if (!result?.ok) throw new AppError('The credit note email could not be sent', StatusCodes.BAD_GATEWAY);
        return { sentTo: customerEmail };
    },

    void: async (id: string, companyId: string) => {
        const refund = await prisma.refund.findFirst({ where: { creditNoteId: id, companyId } });
        if (refund) throw new AppError('This credit note was refunded, so it can\'t be voided', StatusCodes.CONFLICT);
        const { count } = await prisma.creditNote.updateMany({
            where: { id, companyId, status: { in: ['DRAFT', 'ISSUED'] } },
            data: { status: 'VOID' },
        });
        if (count === 0) {
            const cn = await prisma.creditNote.findFirst({ where: { id, companyId }, select: { status: true } });
            if (!cn) throw new AppError('Credit note not found', StatusCodes.NOT_FOUND);
            if (cn.status === 'APPLIED') {
                throw new AppError('This credit note was already taken off an invoice, so it can\'t be voided', StatusCodes.CONFLICT);
            }
        }
    },
};
