import { Router, type Request, type Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { requireUser, restrictTo } from '../middleware/auth';
import { starterPackService } from '../modules/starter-pack/starter-pack.service';
import { catchAsync } from '../utils/catchAsync';

export const starterPacksRouter = Router();

starterPacksRouter.use(requireUser, restrictTo('ADMIN'));

starterPacksRouter.get('/', catchAsync(async (req: Request, res: Response) => {
    const packs = await starterPackService.list(req.user!.companyId);
    res.json({ status: 'success', data: { packs } });
}));

starterPacksRouter.post('/:trade/apply', catchAsync(async (req: Request, res: Response) => {
    const result = await starterPackService.apply(req.user!.companyId, req.params.trade);
    res.status(StatusCodes.CREATED).json({ status: 'success', data: result });
}));
