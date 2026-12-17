import { Router } from 'express';
import { markupRuleController } from '../modules/markup-rules/markup-rules.controller';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';

export const markupRuleRouter = Router();

markupRuleRouter.use(requireUser);
// Office staff price items with the rules; only the owner sets them.
markupRuleRouter.use(restrictTo('ADMIN', 'OFFICE'));
const adminOnly = restrictTo('ADMIN');

markupRuleRouter.get('/', catchAsync(markupRuleController.getAll));
markupRuleRouter.post('/', adminOnly, catchAsync(markupRuleController.upsert));
markupRuleRouter.put('/:id', adminOnly, catchAsync(markupRuleController.update));
markupRuleRouter.delete('/:id', adminOnly, catchAsync(markupRuleController.delete));
markupRuleRouter.post('/:id/apply', adminOnly, catchAsync(markupRuleController.applyToCategory));
markupRuleRouter.post('/calculate', catchAsync(markupRuleController.calculateMarkup));
