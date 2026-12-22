import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { getAgedDebtors } from './aging';
import { z } from 'zod';
import { invoiceService, undeliveredText } from './invoices.service';
import { invoicePdfService } from './invoice-pdf.service';
import { assertPublicInvoiceLink } from '../payments/payments.service';
import type { CustomerDelivery } from '../../services/notifications/notification.service';

// Masks a contact so a technician sees who the pay link went to without exposing
// the full email/phone. e.g. "jane@acme.co" -> "j***@acme.co", "+27821234567" -> "•••4567".
const maskEmail = (email: string): string | null => {
    const [local, domain] = email.split('@');
    if (!domain) return null;
    return `${local.slice(0, 1)}${'*'.repeat(Math.max(1, local.length - 1))}@${domain}`;
};
const maskPhone = (phone: string) => `•••${phone.replace(/\s+/g, '').slice(-4)}`;

/** Masked address of the channel that actually carried the message, or null when nothing went out. */
const maskDelivered = (
    customer: { email?: string | null; phone?: string | null },
    delivery: CustomerDelivery
): string | null => {
    if (delivery.channels.includes('EMAIL') && customer.email) return maskEmail(customer.email);
    if ((delivery.channels.includes('SMS') || delivery.channels.includes('WHATSAPP')) && customer.phone) {
        return maskPhone(customer.phone);
    }
    return null;
};

const deliveryView = (customer: { email?: string | null; phone?: string | null }, delivery: CustomerDelivery) => ({
    sent: delivery.channels.length > 0,
    channels: delivery.channels,
    sentTo: maskDelivered(customer, delivery),
    ...(delivery.channels.length === 0
        ? {
              notSentReason: undeliveredText(delivery, 'Invoice messaging'),
          }
        : {}),
});

export const invoiceController = {
    createFromJob: async (req: Request, res: Response) => {
        const invoice = await invoiceService.createFromJob(req.params.jobId, req.user!.companyId);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { invoice } });
    },

    // Field closeout money step. Technicians get a price-free response (only a
    // masked "sent to" indicator); office/admin also get the invoice.
    sendFieldInvoice: async (req: Request, res: Response) => {
        const result = await invoiceService.sendFieldInvoice(
            req.params.jobId,
            req.user!.companyId,
            { userId: req.user!.userId, role: req.user!.role }
        );
        const view = deliveryView(result.customer ?? {}, result.delivery);

        if (req.user!.role === 'TECHNICIAN') {
            res.status(StatusCodes.OK).json({
                status: 'success',
                data: { ...view, alreadyInvoiced: result.alreadyInvoiced },
            });
            return;
        }

        res.status(StatusCodes.OK).json({
            status: 'success',
            data: {
                ...view,
                alreadyInvoiced: result.alreadyInvoiced,
                invoice: result.invoice,
            },
        });
    },

    resyncFromJob: async (req: Request, res: Response) => {
        const invoice = await invoiceService.resyncFromJob(
            req.params.id,
            req.user!.companyId,
            req.user!.userId
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { invoice } });
    },

    // Bulk invoice generation from selected completed-uninvoiced jobs.
    bulkGenerate: async (req: Request, res: Response) => {
        const { jobIds } = z
            .object({ jobIds: z.array(z.string().min(1)).min(1).max(100) })
            .parse(req.body);
        const result = await invoiceService.bulkGenerateFromJobs(jobIds, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    bulkSend: async (req: Request, res: Response) => {
        const { ids } = z
            .object({ ids: z.array(z.string().min(1)).min(1).max(50) })
            .parse(req.body);
        const result = await invoiceService.bulkSend(Array.from(new Set(ids)), req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    getOne: async (req: Request, res: Response) => {
        const invoice = await invoiceService.getOne(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { invoice } });
    },

    getAll: async (req: Request, res: Response) => {
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
        const status = req.query.status as string | undefined;
        const search = typeof req.query.search === 'string' ? req.query.search : undefined;
        const result = await invoiceService.getAll(req.user!.companyId, page, limit, status, search);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    send: async (req: Request, res: Response) => {
        const { invoice, delivery, customer } = await invoiceService.send(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { invoice, delivery: deliveryView(customer ?? {}, delivery) },
        });
    },

    updateDueDate: async (req: Request, res: Response) => {
        const { dueDate } = z.object({ dueDate: z.coerce.date() }).parse(req.body);
        const invoice = await invoiceService.updateDueDate(req.params.id, req.user!.companyId, req.user!.userId, dueDate);
        res.status(StatusCodes.OK).json({ status: 'success', data: { invoice } });
    },

    void: async (req: Request, res: Response) => {
        const { reason } = z
            .object({ reason: z.string().trim().min(3).max(500) })
            .parse(req.body);
        const invoice = await invoiceService.void(req.params.id, req.user!.companyId, reason);
        res.status(StatusCodes.OK).json({ status: 'success', data: { invoice } });
    },

    // Tax invoice PDF (office). Returns the document inline.
    pdf: async (req: Request, res: Response) => {
        const { buffer, invoiceNumber } = await invoicePdfService.renderById(
            req.params.id,
            req.user!.companyId
        );
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${invoiceNumber}.pdf"`);
        res.status(StatusCodes.OK).send(buffer);
    },

    // Public tax invoice PDF via the pay-link token (no auth).
    publicPdf: async (req: Request, res: Response) => {
        await assertPublicInvoiceLink(req.params.token);
        const { buffer, invoiceNumber } = await invoicePdfService.renderByToken(req.params.token);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${invoiceNumber}.pdf"`);
        res.status(StatusCodes.OK).send(buffer);
    },

    aging: async (req: Request, res: Response) => {
        const data = await getAgedDebtors(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data });
    },

    getOverdue: async (req: Request, res: Response) => {
        const invoices = await invoiceService.getOverdue(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { invoices } });
    },

    getUninvoicedJobs: async (req: Request, res: Response) => {
        const jobs = await invoiceService.getUninvoicedJobs(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { jobs } });
    },

    sendReminder: async (req: Request, res: Response) => {
        const result = await invoiceService.sendReminder(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    sendBulkReminders: async (req: Request, res: Response) => {
        const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).parse(req.body);
        const results = await invoiceService.sendBulkReminders(ids, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { results } });
    },
};
