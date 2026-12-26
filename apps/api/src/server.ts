// Must be first: error tracking hooks Node before the app loads.
import './instrument';
import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import cookieParser from 'cookie-parser';
import { config, checkStorageConfig } from './config/env';
import { logger } from './utils/logger';
import { errorHandler } from './middleware/error';
import { deserializeUser } from './middleware/auth';
import { blockWritesWhenReadOnly } from './middleware/readOnly';
import { socketService } from './services/socket.service';
import { startRecurringScheduler } from './modules/recurring/recurring.service';
import { startReviewScheduler } from './modules/reviews/review.service';
import { startCampaignScheduler } from './modules/campaigns/campaigns.service';
import { startDunningScheduler } from './modules/dunning/dunning.service';
import { startEstimateFollowupScheduler } from './modules/estimates/followups.service';
import { startMembershipMaintenanceScheduler } from './modules/memberships/maintenance.service';
import { startInventoryAlertScheduler } from './modules/inventory-alerts/inventory-alerts.service';
import { startAppointmentReminderScheduler } from './modules/scheduling/reminders.service';
import { startVanServiceScheduler } from './modules/vans/van-service.service';
import { startWeeklySummaryScheduler } from './modules/owner-emails/weekly-summary.service';
import { startTrialEndingScheduler } from './modules/owner-emails/trial-ending.service';
import { startIdempotencyKeyPurgeScheduler } from './middleware/idempotency';
import { startLocationRetentionScheduler } from './modules/tracking/location-retention';

// Routes
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { userRouter } from './routes/users';
import { timeOffRouter } from './routes/time-off';
import { companyRouter } from './routes/company';
import { customerRouter } from './routes/customers';
import { schedulingRouter } from './routes/scheduling';
import { jobRouter } from './routes/jobs';
import { financeRouter } from './routes/finance';
import { operationsRouter } from './routes/operations';
import { analyticsRouter } from './routes/analytics';
import { catchAsync } from './utils/catchAsync';
import { whatsappWebhookReceive, whatsappWebhookVerify } from './modules/messaging/whatsapp-webhook';
import { paymentsRouter, publicPaymentsRouter, stripeWebhookHandler } from './routes/payments';
import { jobPhotosRouter } from './routes/jobPhotos';
import { trackingRouter } from './routes/tracking';
import { publicBookingsRouter, bookingsRouter } from './routes/bookings';
import { recurringRouter } from './routes/recurring';
import { supplierRouter } from './routes/suppliers';
import { priceBookRouter } from './routes/priceBook';
import { publicPortalRouter, portalRouter } from './routes/portal';
import { projectsRouter } from './routes/projects';
import { timeTrackingRouter } from './routes/timeTracking';
import { digitalFormsRouter, publicCertificatesRouter } from './routes/digitalForms';
import { inventoryTransfersRouter } from './routes/inventoryTransfers';
import { membershipRouter } from './routes/memberships';
import { campaignRouter } from './routes/campaigns';
import { permitRouter } from './routes/permits';
import { subcontractorRouter } from './routes/subcontractors';
import { financingRouter } from './routes/financing';
import { flatRateRouter } from './routes/flatRate';
import { customerNoteRouter } from './routes/customerNotes';
import { warrantyClaimRouter } from './routes/warrantyClaims';
import { certificationRouter } from './routes/certifications';
import { markupRuleRouter } from './routes/markupRules';
import { vanRouter } from './routes/vans';
import { sageExportRouter } from './routes/sageExport';
import { leadsRouter } from './routes/leads';
import { jobTemplatesRouter } from './routes/jobTemplates';
import { starterPacksRouter } from './routes/starterPacks';
import { messagingRouter, publicMessagingRouter } from './routes/messaging';
import { callsRouter, publicCallsRouter } from './routes/calls';
import { dunningRouter } from './routes/dunning';
import { creditNotesRouter } from './routes/creditNotes';
import { statementsRouter } from './routes/statements';
import { documentsRouter } from './routes/documents';
import { inventoryAlertsRouter } from './routes/inventoryAlerts';
import { branchesRouter } from './routes/branches';
import { notificationTemplatesRouter } from './routes/notificationTemplates';
import { publicTrackerRouter } from './routes/scheduling';
import { searchRouter } from './routes/search';
import { pushRouter } from './routes/push';
import { notificationFeedRouter } from './routes/notificationFeed';
import { ownerSummaryRouter } from './routes/ownerSummary';
if (config.NODE_ENV === 'production' && !isEncryptionConfigured()) {
  logger.warn('DATA_ENCRYPTION_KEY is not set: payment keys and two-step sign-in secrets are stored unencrypted');
}

const app = express();
const httpServer = createServer(app);

socketService.init(httpServer);

import { isEncryptionConfigured } from './utils/secret-box';
import { maskedRequest } from './utils/log-url';
import { accountLimiter, authLimiter, resetRequestIpLimiter, resetRequestLimiter, credentialIpLimiter, refreshLimiter, apiLimiter, publicEndpointLimiter, bookingLimiter, webhookLimiter } from './middleware/rateLimit';
import { clientIpFromHeader } from './middleware/clientIp';

// Security
app.disable('x-powered-by');
app.set('trust proxy', config.TRUST_PROXY);
// Before every rate limiter: they key on req.ip.
app.use(clientIpFromHeader(config.CLIENT_IP_HEADER));
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'same-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", config.WEB_URL],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || origin === config.WEB_URL) {
        callback(null, true);
        return;
      }
      callback(new Error('Blocked by CORS'));
    },
    credentials: true,
  })
);

// Stripe webhook MUST receive the raw body — register it BEFORE express.json().
app.post(
  '/webhooks/stripe',
  webhookLimiter,
  express.raw({ type: 'application/json' }),
  stripeWebhookHandler
);

// Meta signs the raw body too, so the WhatsApp status webhook also comes before express.json().
app.get('/webhooks/whatsapp', webhookLimiter, whatsappWebhookVerify);
app.post('/webhooks/whatsapp', webhookLimiter, express.raw({ type: 'application/json' }), catchAsync(whatsappWebhookReceive));

// Rate limiting
app.use('/public/payments', publicEndpointLimiter);
app.use('/public/portal', publicEndpointLimiter);
app.use('/public/certificates', publicEndpointLimiter);
app.use('/public/bookings', bookingLimiter);
app.use('/', apiLimiter);

// Logging
// clientIp is the address rate limits use (req.ip), so a log line shows whether
// the proxy settings (TRUST_PROXY, CLIENT_IP_HEADER) see the real customer.
app.use(pinoHttp({
  logger,
  serializers: { req: maskedRequest },
  customProps: (req) => ({ clientIp: (req as express.Request).ip }),
}));

// Body & Cookie parsing
app.use(express.json({ limit: config.API_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: config.API_BODY_LIMIT }));
app.use(cookieParser());

// Credential endpoints are limited per account, which needs the parsed body —
// so these mount after express.json(), unlike the limiters above.
app.use('/auth/login', credentialIpLimiter, authLimiter, accountLimiter);
app.use('/auth/register', credentialIpLimiter, authLimiter);
app.use('/auth/refresh', refreshLimiter);
app.use('/auth/forgot-password', resetRequestIpLimiter, resetRequestLimiter);
app.use('/auth/reset-password', credentialIpLimiter, authLimiter);

// Public (no-auth) routes
app.use('/public/payments', publicPaymentsRouter);
app.use('/public/bookings', publicBookingsRouter);
app.use('/public/portal', publicPortalRouter);
app.use('/public/messaging', publicMessagingRouter);
app.use('/public/calls', publicCallsRouter);
app.use('/public/track', publicTrackerRouter);
app.use('/public/certificates', publicCertificatesRouter);

// Auth deserialization for everything below
app.use(deserializeUser);
app.use(blockWritesWhenReadOnly);

// Authenticated routes
app.use('/health', healthRouter);
app.use('/auth', authRouter);
app.use('/users', userRouter);
app.use('/time-off', timeOffRouter);
app.use('/company', companyRouter);
app.use('/customers', customerRouter);
app.use('/schedule', schedulingRouter);
app.use('/jobs', jobRouter);
app.use('/finance', financeRouter);
app.use('/operations', operationsRouter);
app.use('/analytics', analyticsRouter);
app.use('/payments', paymentsRouter);
app.use('/media', jobPhotosRouter);
app.use('/tracking', trackingRouter);
app.use('/bookings', bookingsRouter);
app.use('/recurring', recurringRouter);
app.use('/suppliers', supplierRouter);
app.use('/price-book', priceBookRouter);
app.use('/portal', portalRouter);
app.use('/projects', projectsRouter);
app.use('/time-tracking', timeTrackingRouter);
app.use('/digital-forms', digitalFormsRouter);
app.use('/inventory-transfers', inventoryTransfersRouter);
app.use('/memberships', membershipRouter);
app.use('/campaigns', campaignRouter);
app.use('/permits', permitRouter);
app.use('/subcontractors', subcontractorRouter);
app.use('/financing', financingRouter);
app.use('/flat-rate', flatRateRouter);
app.use('/customer-notes', customerNoteRouter);
app.use('/warranty-claims', warrantyClaimRouter);
app.use('/certifications', certificationRouter);
app.use('/markup-rules', markupRuleRouter);
app.use('/vans', vanRouter);
app.use('/finance/export', sageExportRouter);
app.use('/leads', leadsRouter);
app.use('/job-templates', jobTemplatesRouter);
app.use('/starter-packs', starterPacksRouter);
app.use('/messaging', messagingRouter);
app.use('/calls', callsRouter);
app.use('/dunning', dunningRouter);
app.use('/credit-notes', creditNotesRouter);
app.use('/statements', statementsRouter);
app.use('/documents', documentsRouter);
app.use('/inventory-alerts', inventoryAlertsRouter);
app.use('/branches', branchesRouter);
app.use('/notification-templates', notificationTemplatesRouter);
app.use('/owner-summary', ownerSummaryRouter);
app.use('/search', searchRouter);
app.use('/push', pushRouter);
app.use('/notifications', notificationFeedRouter);

// Error handling
app.use(errorHandler);

httpServer.listen(config.PORT, () => {
  logger.info(`API running on port ${config.PORT} in ${config.NODE_ENV} mode`);
  const storageWarning = checkStorageConfig(config);
  if (storageWarning) logger.warn(storageWarning);
  startRecurringScheduler();
  startReviewScheduler();
  startCampaignScheduler();
  startDunningScheduler();
  startEstimateFollowupScheduler();
  startMembershipMaintenanceScheduler();
  startInventoryAlertScheduler();
  startAppointmentReminderScheduler();
  startVanServiceScheduler();
  startWeeklySummaryScheduler();
  startTrialEndingScheduler();
  startIdempotencyKeyPurgeScheduler();
  startLocationRetentionScheduler();
});
