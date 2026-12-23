import type { NextFunction, Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { prisma } from '@fieldio/database';
import { isReadOnly } from '../modules/plans/plan';
import { config } from '../config/env';
import { AppError } from './error';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Still open while read-only: signing in and out, own notifications, and taking the books out.
const ALWAYS_ALLOWED = ['/auth', '/push', '/notifications', '/finance/export'];

const READ_ONLY_MESSAGE =
    'This Fieldio account is read-only because the trial or subscription has ended. Nothing has been deleted. Contact Fieldio';
const howToReachUs = () => {
    const ways = [config.FIELDIO_CONTACT_EMAIL, config.FIELDIO_CONTACT_PHONE].filter(Boolean);
    return ways.length ? ` (${ways.join(' or ')})` : '';
};
const READ_ONLY_FIELD_MESSAGE = "Your company's Fieldio account is read-only right now. Please tell your office.";

/**
 * Refuses changes by a company whose trial lapsed unpaid. Reads always work.
 * Read fresh each time so paying switches the account back on at once.
 * Customer-facing routes (portal, payments) are mounted before this on purpose:
 * a firm's customers can still see and pay what they owe.
 */
export const blockWritesWhenReadOnly = async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || SAFE_METHODS.has(req.method)) return next();
    if (ALWAYS_ALLOWED.some((p) => req.path === p || req.path.startsWith(`${p}/`))) return next();
    try {
        const company = await prisma.company.findUnique({
            where: { id: req.user.companyId },
            select: { billingStatus: true, trialEndsAt: true },
        });
        if (company && isReadOnly(company)) {
            const message = req.user.role === 'TECHNICIAN' ? READ_ONLY_FIELD_MESSAGE : `${READ_ONLY_MESSAGE}${howToReachUs()} to switch it back on.`;
            return next(new AppError(message, StatusCodes.PAYMENT_REQUIRED, true, 'READ_ONLY'));
        }
        next();
    } catch (err) {
        next(err);
    }
};
