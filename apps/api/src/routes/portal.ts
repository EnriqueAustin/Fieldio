import { Router } from 'express';
import { portalController } from '../modules/portal/portal.controller';
import { requireUser, restrictTo } from '../middleware/auth';
import { catchAsync } from '../utils/catchAsync';

export const publicPortalRouter = Router();

publicPortalRouter.get('/:token', catchAsync(portalController.getDashboard));
publicPortalRouter.get('/:token/jobs/:jobId', catchAsync(portalController.getJobDetail));
publicPortalRouter.post('/:token/estimates/:estimateId/approve', catchAsync(portalController.approveEstimate));
publicPortalRouter.post('/:token/estimates/:estimateId/decline', catchAsync(portalController.declineEstimate));
publicPortalRouter.post('/:token/estimates/:estimateId/request-changes', catchAsync(portalController.requestQuoteChanges));
publicPortalRouter.get('/:token/estimates/:estimateId/pdf', catchAsync(portalController.quotePdf));
publicPortalRouter.post('/:token/estimates/:estimateId/deposit/:gateway', catchAsync(portalController.payDeposit));
publicPortalRouter.post('/:token/estimates/:estimateId/financing', catchAsync(portalController.requestFinancing));
publicPortalRouter.get('/:token/jobs/:jobId/reschedule', catchAsync(portalController.getRescheduleOptions));
publicPortalRouter.post('/:token/jobs/:jobId/reschedule', catchAsync(portalController.rescheduleJob));
publicPortalRouter.put('/:token/messaging', catchAsync(portalController.setMessaging));

export const portalRouter = Router();

portalRouter.use(requireUser);
const officeOnly = restrictTo('ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT');
// A portal link exposes the customer's quotes and invoices: office roles only.
portalRouter.post('/customers/:customerId/portal-link', officeOnly, catchAsync(portalController.generateLink));
portalRouter.delete('/customers/:customerId/portal-links', officeOnly, catchAsync(portalController.revokeLinks));
