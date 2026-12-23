import { Router, Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { creditNotesService } from '../modules/credit-notes/credit-notes.service';
import { creditNotePdfService } from '../modules/credit-notes/credit-note-pdf.service';
import { paymentsController } from '../modules/payments/payments.controller';
import { requireUser, restrictTo } from '../middleware/auth';
import { idempotency } from '../middleware/idempotency';
import { catchAsync } from '../utils/catchAsync';

export const creditNotesRouter = Router();
creditNotesRouter.use(requireUser);

// Credit notes are money documents: never readable by technicians.
const officeRead = restrictTo('ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT');

creditNotesRouter.get('/', officeRead, catchAsync(async (req: Request, res: Response) => {
    const invoiceId = typeof req.query.invoiceId === 'string' ? req.query.invoiceId : undefined;
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
    const notes = await creditNotesService.list(req.user!.companyId, { invoiceId, customerId });
    res.status(StatusCodes.OK).json({ status: 'success', data: { notes } });
}));

creditNotesRouter.get('/:id/pdf', officeRead, catchAsync(async (req: Request, res: Response) => {
    const { buffer, number } = await creditNotePdfService.render(req.params.id, req.user!.companyId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${number}.pdf"`);
    res.status(StatusCodes.OK).send(buffer);
}));

creditNotesRouter.post('/:id/send', restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'), catchAsync(async (req: Request, res: Response) => {
    const result = await creditNotesService.send(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success', data: result });
}));

creditNotesRouter.get('/:id', officeRead, catchAsync(async (req: Request, res: Response) => {
    const note = await creditNotesService.get(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success', data: { note } });
}));

creditNotesRouter.post('/', restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'), idempotency, catchAsync(async (req: Request, res: Response) => {
    const note = await creditNotesService.create(req.user!.companyId, req.body);
    res.status(StatusCodes.CREATED).json({ status: 'success', data: { note } });
}));

creditNotesRouter.post('/:id/issue', restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'), catchAsync(async (req: Request, res: Response) => {
    const note = await creditNotesService.issue(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success', data: { note } });
}));

creditNotesRouter.post('/:id/apply', restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'), catchAsync(async (req: Request, res: Response) => {
    const note = await creditNotesService.apply(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success', data: { note } });
}));

creditNotesRouter.post('/:id/refund', restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT'), idempotency, catchAsync(paymentsController.refundCreditNote));

creditNotesRouter.post('/:id/void', restrictTo('ADMIN', 'OFFICE'), catchAsync(async (req: Request, res: Response) => {
    await creditNotesService.void(req.params.id, req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: 'success' });
}));
