import { Router, type Request, type Response } from 'express';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';
import { weeklySummaryService } from '../modules/owner-emails/weekly-summary.service';

export const ownerSummaryRouter = Router();
ownerSummaryRouter.use(requireUser, restrictTo('ADMIN'));

ownerSummaryRouter.get('/', catchAsync(async (req: Request, res: Response) => {
    res.json({ status: 'success', data: await weeklySummaryService.getPreferences(req.user!.companyId, req.user!.userId) });
}));
ownerSummaryRouter.put('/', catchAsync(async (req: Request, res: Response) => {
    res.json({ status: 'success', data: await weeklySummaryService.updatePreferences(req.user!.companyId, req.user!.userId, req.body) });
}));
ownerSummaryRouter.post('/preview', catchAsync(async (req: Request, res: Response) => {
    res.json({ status: 'success', data: await weeklySummaryService.sendPreview(req.user!.companyId, req.user!.userId) });
}));
