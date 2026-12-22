import * as Sentry from '@sentry/node';
import { maskLinkTokens } from './utils/log-url';
import dotenv from 'dotenv';

// Same root .env the config loads; needed here because this runs first.
dotenv.config({ path: '../../.env' });

/**
 * Error tracking. Off unless SENTRY_DSN is set, so dev and tests are untouched.
 * Imported first in server.ts so Sentry can hook Node before anything loads.
 * Request bodies, cookies and IPs are not sent (customer data stays here).
 */
const dsn = process.env.SENTRY_DSN?.trim();

export const sentryEnabled = Boolean(dsn);

if (dsn) {
    Sentry.init({
        dsn,
        environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'production',
        sendDefaultPii: false,
        tracesSampleRate: 0,
        beforeSend(event) {
            if (event.request) {
                delete event.request.data;
                delete event.request.cookies;
                delete event.request.query_string;
                if (event.request.url) event.request.url = maskLinkTokens(event.request.url);
                if (event.request.headers) {
                    delete event.request.headers.authorization;
                    delete event.request.headers.cookie;
                    delete event.request.headers.referer;
                }
            }
            if (event.user) event.user = { id: event.user.id };
            return event;
        },
    });
}

/** Report an unexpected (5xx) error. A no-op when Sentry is off. */
export function reportError(err: unknown, context?: { method?: string; path?: string; userId?: string; companyId?: string }) {
    if (!sentryEnabled) return;
    Sentry.withScope((scope) => {
        if (context?.userId) scope.setUser({ id: context.userId });
        if (context?.companyId) scope.setTag('companyId', context.companyId);
        if (context?.method && context?.path) scope.setTag('route', `${context.method} ${maskLinkTokens(context.path)}`);
        Sentry.captureException(err);
    });
}
