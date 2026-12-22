import { Router } from 'express';
import { dunningController } from '../modules/dunning/dunning.controller';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';

export const dunningRouter = Router();
dunningRouter.use(requireUser);
// Dunning rules are billing config — office/accounting only, never TECHNICIAN.
const billing = restrictTo('ADMIN', 'OFFICE', 'ACCOUNTANT');
dunningRouter.get('/status', billing, catchAsync(dunningController.status));
dunningRouter.patch('/enabled', restrictTo('ADMIN'), catchAsync(dunningController.setEnabled));
dunningRouter.get('/rules', billing, catchAsync(dunningController.listRules));
dunningRouter.post('/rules', billing, catchAsync(dunningController.createRule));
dunningRouter.patch('/rules/:id', billing, catchAsync(dunningController.updateRule));
dunningRouter.delete('/rules/:id', restrictTo('ADMIN', 'OFFICE'), catchAsync(dunningController.deleteRule));
dunningRouter.post('/seed', billing, catchAsync(dunningController.seedDefaults));
dunningRouter.post('/run-now', billing, catchAsync(dunningController.runNow));
