import { Router, Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { requireUser } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';
import { notificationFeedService } from '../modules/notification-feed/notification-feed.service';

// The signed-in user's own stored notifications (the bell). Every query is
// scoped to the caller, so no role guard beyond authentication is needed.
export const notificationFeedRouter = Router();
notificationFeedRouter.use(requireUser);

notificationFeedRouter.get('/', catchAsync(async (req: Request, res: Response) => {
    const { companyId, userId, role } = req.user!;
    const data = await notificationFeedService.list(companyId, userId, req.query, role === 'TECHNICIAN');
    res.status(StatusCodes.OK).json({ status: 'success', data });
}));

notificationFeedRouter.post('/read', catchAsync(async (req: Request, res: Response) => {
    const { companyId, userId } = req.user!;
    const data = await notificationFeedService.markRead(companyId, userId, req.body);
    res.status(StatusCodes.OK).json({ status: 'success', data });
}));
