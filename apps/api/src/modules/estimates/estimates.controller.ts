import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { dateInput } from '../../utils/date-range';
import { depositsService } from '../deposits/deposits.service';
import { declineBodySchema } from './quote-tracking';
import { estimatePdfService } from './estimate-pdf.service';
import { estimateService } from './estimates.service';
import { undeliveredText } from '../invoices/invoices.service';

const depositPaymentSchema = z.object({
    amount: z.number().positive().multipleOf(0.01, 'Use at most two decimals'),
    method: z.enum(['CASH', 'CHECK', 'EFT', 'OTHER']),
    reference: z.string().trim().max(100).optional(),
    note: z.string().trim().max(500).optional(),
    paidAt: dateInput.optional(),
});

export const estimateController = {
    create: async (req: Request, res: Response) => {
        const estimate = await estimateService.create(req.user!.companyId, req.body);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { estimate } });
    },

    update: async (req: Request, res: Response) => {
        const estimate = await estimateService.update(req.params.id, req.user!.companyId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: { estimate } });
    },

    createFromField: async (req: Request, res: Response) => {
        const estimate = await estimateService.createFromField(
            req.user!.companyId,
            req.user!.role,
            req.body,
            req.user!.userId
        );
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { estimate } });
    },

    getAll: async (req: Request, res: Response) => {
        const status = req.query.status as string | undefined;
        const estimates = await estimateService.getAll(req.user!.companyId, status);
        res.status(StatusCodes.OK).json({ status: 'success', data: { estimates } });
    },

    send: async (req: Request, res: Response) => {
        const { delivery, ...result } = await estimateService.send(req.params.id, req.user!.companyId);
        const sent = delivery.channels.length > 0;
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: {
                ...result,
                delivery: { sent, channels: delivery.channels, ...(sent ? {} : { notSentReason: undeliveredText(delivery, 'Quote messaging') }) },
            },
        });
    },

    decline: async (req: Request, res: Response) => {
        const estimate = await estimateService.decline(req.params.id, req.user!.companyId, declineBodySchema.parse(req.body ?? {}));
        res.status(StatusCodes.OK).json({ status: 'success', data: { estimate } });
    },

    deleteDraft: async (req: Request, res: Response) => {
        await estimateService.deleteDraft(req.params.id, req.user!.companyId, req.user!.userId);
        res.status(StatusCodes.OK).json({ status: 'success', data: null });
    },

    revise: async (req: Request, res: Response) => {
        const estimate = await estimateService.revise(req.params.id, req.user!.companyId);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { estimate } });
    },

    getOne: async (req: Request, res: Response) => {
        const estimate = await estimateService.getOne(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { estimate } });
    },

    pdf: async (req: Request, res: Response) => {
        const { buffer, quoteNumber } = await estimatePdfService.renderById(req.params.id, req.user!.companyId);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${quoteNumber}.pdf"`);
        res.status(StatusCodes.OK).send(buffer);
    },

    approveWithSignature: async (req: Request, res: Response) => {
        const estimate = await estimateService.approveWithSignature(
            req.params.id,
            req.user!.companyId,
            req.body
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { estimate } });
    },

    recordDeposit: async (req: Request, res: Response) => {
        const input = depositPaymentSchema.parse(req.body);
        const { deposit } = await depositsService.recordManual(req.params.id, req.user!.companyId, req.user!.userId, input);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { deposit } });
    },

    jobDeposit: async (req: Request, res: Response) => {
        const deposit = await depositsService.forJob(req.params.jobId, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { deposit } });
    },

    depositsToRefund: async (req: Request, res: Response) => {
        const deposits = await depositsService.toRefund(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { deposits } });
    },

    convertToJob: async (req: Request, res: Response) => {
        const job = await estimateService.convertToJob(req.params.id, req.user!.companyId, req.body ?? {});
        res.status(StatusCodes.OK).json({ status: 'success', data: { job } });
    },

    addOption: async (req: Request, res: Response) => {
        const option = await estimateService.addOption(req.params.id, req.user!.companyId, req.body);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { option } });
    },

    getOptions: async (req: Request, res: Response) => {
        const options = await estimateService.getOptions(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { options } });
    },

    acceptOption: async (req: Request, res: Response) => {
        const option = await estimateService.acceptOption(req.params.optionId, req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { option } });
    }
};
