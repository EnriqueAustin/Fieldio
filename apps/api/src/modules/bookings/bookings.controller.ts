import { isReadOnly } from '../plans/plan';
import { toSaE164 } from '../../utils/phone';
import { FIELD_STAFF } from '../../utils/field-staff';
import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { companyValidUntil } from '../estimates/quote-expiry';
import { AppError } from '../../middleware/error';
import { logger } from '../../utils/logger';
import { socketService } from '../../services/socket.service';
import { notificationService } from '../../services/notifications/notification.service';
import { normalizeCompanySettings } from '../company/company-settings';
import { computeBookingWindows, isOfferedWindowStart, type BusinessHours } from './booking-slots';
import { acknowledgeBooking, looksUrgent, resolveBookingCustomer, resolveBookingProperty } from './booking-intake';
import { assertHuman } from './turnstile';
import { jobDurationMin } from '../scheduling/job-duration';

const WINDOW_MINUTES = 120;
const BUSY_JOB_STATUSES = ['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED'] as const;

/** Open arrival windows for a company's public booking page. */
async function openWindows(company: { id: string; settings: unknown }, now = new Date()) {
    const settings = normalizeCompanySettings(company.settings as any);
    const timeZone = settings.regional?.timezone || 'Africa/Johannesburg';
    const horizonDays = 14;
    const horizonEnd = new Date(now.getTime() + (horizonDays + 1) * 86_400_000);
    const [techCount, jobs] = await Promise.all([
        prisma.user.count({ where: { companyId: company.id, ...FIELD_STAFF, status: 'ACTIVE' } }),
        prisma.job.findMany({
            where: {
                companyId: company.id,
                deletedAt: null,
                status: { in: [...BUSY_JOB_STATUSES] },
                scheduledStart: { lt: horizonEnd },
                OR: [{ scheduledEnd: { gt: now } }, { scheduledEnd: null, scheduledStart: { gt: new Date(now.getTime() - 86_400_000) } }],
            },
            select: { scheduledStart: true, scheduledEnd: true },
        }),
    ]);
    const busy = jobs
        .filter((j) => j.scheduledStart)
        .map((j) => ({
            start: j.scheduledStart as Date,
            end: j.scheduledEnd ?? new Date((j.scheduledStart as Date).getTime() + 3600_000),
        }));
    const windows = computeBookingWindows({
        businessHours: settings.businessHours as BusinessHours,
        timeZone,
        now,
        techCount,
        busy,
        horizonDays,
        windowMinutes: WINDOW_MINUTES,
        closedDates: settings.closedDates,
    });
    return { timeZone, windows };
}

const bookingsClosed = (company: { name: string; settings: unknown }) => {
    const { phone } = normalizeCompanySettings(company.settings).contact;
    return `${company.name} is not taking online bookings right now. Please phone them${phone ? ` on ${phone}` : ''} instead.`;
};
const PHONE_HINT = 'Enter a valid phone number, for example 082 123 4567';

/** South African numbers in any common format, or an international number with a leading +. */
function isPlausiblePhone(value: string) {
    if (!/^[+\d\s()\-.]+$/.test(value)) return false;
    return toSaE164(value) !== null || /^\+\d{8,15}$/.test(value.replace(/[^\d+]/g, ''));
}

// Anonymous form: every field is bounded, with a message the customer can act on.
const publicSubmitSchema = z.object({
    name: z.string().trim().min(2, 'Please enter your name').max(80, 'Name must be 80 characters or fewer'),
    email: z.string().trim().email('Enter a valid email address').max(200, 'Email must be 200 characters or fewer').optional(),
    phone: z.string().trim().max(30, 'Phone number must be 30 characters or fewer').refine(isPlausiblePhone, PHONE_HINT).optional(),
    addressLine1: z.string().trim().max(200, 'Street address must be 200 characters or fewer').optional(),
    city: z.string().trim().max(80, 'Suburb or town must be 80 characters or fewer').optional(),
    state: z.string().trim().max(80).optional(),
    zip: z.string().trim().max(20, 'Postal code must be 20 characters or fewer').optional(),
    serviceType: z.string().trim().max(120, 'Type of work must be 120 characters or fewer').optional(),
    description: z.string().trim().min(5, 'Please tell us a little more about the problem').max(2000, 'Please keep the description to 2000 characters or fewer'),
    preferredDate: z.string().datetime().optional(),
    urgent: z.boolean().optional(),
    captchaToken: z.string().max(4096).optional(),
});

/** Atomically mark a booking converted; a second click or dispatcher gets a 409. */
async function claimBooking(tx: any, id: string, companyId: string) {
    const claimed = await tx.bookingRequest.updateMany({
        where: { id, companyId, status: { not: 'CONVERTED' } },
        data: { status: 'CONVERTED' },
    });
    if (claimed.count === 0) throw new AppError('Booking has already been converted', StatusCodes.CONFLICT);
}

type BookingStatus = 'NEW' | 'CONTACTED' | 'CONVERTED' | 'REJECTED';

/**
 * Moves a request to `to` from one of the `from` statuses. Asking for the state it is
 * already in succeeds; any other state is a 409 so a converted request is never closed.
 */
async function moveBooking(id: string, companyId: string, from: BookingStatus[], to: BookingStatus, refusal: string) {
    const booking = await prisma.bookingRequest.findFirst({ where: { id, companyId } });
    if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
    if (booking.status === to) return booking;
    const moved = await prisma.bookingRequest.updateMany({
        where: { id, companyId, status: { in: from } },
        data: { status: to },
    });
    if (moved.count === 0) throw new AppError(refusal, StatusCodes.CONFLICT);
    return prisma.bookingRequest.findFirst({ where: { id, companyId } });
}

// A request names no job type, so a converted job holds the default length from
// the requested window's start until dispatch sets the real one.
const BOOKING_SLOT_MS = jobDurationMin({}) * 60_000;

export const bookingsController = {
    /**
     * Public submission — used by /book/:companyId on the marketing site.
     */
    submit: async (req: Request, res: Response) => {
        const companyId = req.params.companyId;
        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) throw new AppError('Company not found', StatusCodes.NOT_FOUND);

        if (isReadOnly(company)) throw new AppError(bookingsClosed(company), StatusCodes.CONFLICT);

        const { captchaToken, ...body } = publicSubmitSchema.parse(req.body);
        await assertHuman(captchaToken, req.ip);
        // A requested time must be one of the windows we actually offer, so a
        // hand-made request can't book 02:00 on a Sunday or a full window.
        if (body.preferredDate) {
            const { windows } = await openWindows(company);
            if (!isOfferedWindowStart(windows, new Date(body.preferredDate))) {
                throw new AppError('That time is no longer available. Please pick another window.', StatusCodes.CONFLICT);
            }
        }
        const booking = await prisma.bookingRequest.create({
            data: {
                companyId,
                ...body,
                urgent: body.urgent === true,
                preferredDate: body.preferredDate ? new Date(body.preferredDate) : undefined,
            },
        });

        socketService.emitToCompany(companyId, 'booking:received', booking);
        void acknowledgeBooking(company, booking, WINDOW_MINUTES);
        void notificationService
            .notifyStaff(companyId, booking.urgent ? 'Urgent web booking' : 'New web booking', `${booking.name ?? 'A customer'} asked for a visit on the booking page. Open Bookings to reply.`, '/bookings')
            .catch((err) => logger.warn({ err, companyId }, 'Booking staff alert failed'));
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { booking } });
    },

    /** Public: company name and the arrival windows customers can pick from. */
    windows: async (req: Request, res: Response) => {
        const company = await prisma.company.findUnique({
            where: { id: req.params.companyId },
            select: { id: true, name: true, settings: true, billingStatus: true, trialEndsAt: true },
        });
        if (!company) throw new AppError('Company not found', StatusCodes.NOT_FOUND);
        if (isReadOnly(company)) throw new AppError(bookingsClosed(company), StatusCodes.CONFLICT);
        const { timeZone, windows } = await openWindows(company);
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { companyName: company.name, timeZone, windowMinutes: WINDOW_MINUTES, windows },
        });
    },

    list: async (req: Request, res: Response) => {
        const bookings = await prisma.bookingRequest.findMany({
            where: { companyId: req.user!.companyId },
            orderBy: { createdAt: 'desc' },
        });
        res.json({
            status: 'success',
            data: { bookings: bookings.map((b) => ({ ...b, mayBeUrgent: !b.urgent && looksUrgent(b) })) },
        });
    },

    markContacted: async (req: Request, res: Response) => {
        const booking = await moveBooking(
            req.params.id, req.user!.companyId, ['NEW'], 'CONTACTED', 'Only a new request can be marked as contacted'
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { booking } });
    },

    /** The customer is not told: spam and mistakes are closed quietly. */
    reject: async (req: Request, res: Response) => {
        const booking = await moveBooking(
            req.params.id, req.user!.companyId, ['NEW', 'CONTACTED'], 'REJECTED', "A converted request can't be rejected"
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { booking } });
    },

    /**
     * Convert a booking to a customer + property + REQUESTED job.
     */
    convert: async (req: Request, res: Response) => {
        const companyId = req.user!.companyId;
        const booking = await prisma.bookingRequest.findFirst({
            where: { id: req.params.id, companyId },
        });
        if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
        if (booking.status === 'CONVERTED') {
            throw new AppError('Booking has already been converted', StatusCodes.CONFLICT);
        }

        const result = await prisma.$transaction(async (tx) => {
            await claimBooking(tx, booking.id, companyId);
            const customer = await resolveBookingCustomer(tx, companyId, booking);
            const property = await resolveBookingProperty(tx, companyId, customer.id, booking);

            const job = await tx.job.create({
                data: {
                    companyId,
                    customerId: customer.id,
                    propertyId: property.id,
                    title: booking.serviceType ?? 'Service request',
                    description: booking.description,
                    scheduledStart: booking.preferredDate,
                    // A start with no end used to drop off the tech's week and
                    // never clash; a booking is a one-hour slot until dispatch
                    // sets the real length.
                    scheduledEnd: booking.preferredDate
                        ? new Date(booking.preferredDate.getTime() + BOOKING_SLOT_MS)
                        : null,
                    status: 'REQUESTED',
                    priority: booking.urgent ? 'EMERGENCY' : 'MEDIUM',
                },
            });

            await tx.bookingRequest.update({
                where: { id: booking.id },
                data: { customerId: customer.id },
            });

            return { customer, property, job };
        });

        res.status(StatusCodes.CREATED).json({ status: 'success', data: result });
    },

    /** "Can you quote?" requests: customer + site + a draft quote, with the request on the customer's record. */
    convertToQuote: async (req: Request, res: Response) => {
        const companyId = req.user!.companyId;
        const booking = await prisma.bookingRequest.findFirst({ where: { id: req.params.id, companyId } });
        if (!booking) throw new AppError('Booking not found', StatusCodes.NOT_FOUND);
        if (booking.status === 'CONVERTED') throw new AppError('Booking has already been converted', StatusCodes.CONFLICT);

        const validUntil = await companyValidUntil(companyId);
        const result = await prisma.$transaction(async (tx) => {
            await claimBooking(tx, booking.id, companyId);
            const customer = await resolveBookingCustomer(tx, companyId, booking);
            await resolveBookingProperty(tx, companyId, customer.id, booking);
            const estimate = await tx.estimate.create({
                data: { companyId, customerId: customer.id, status: 'DRAFT', items: [], total: 0, validUntil },
            });
            await tx.customerNote.create({
                data: {
                    companyId,
                    customerId: customer.id,
                    userId: req.user!.userId,
                    subject: `Quote request: ${booking.serviceType ?? 'online booking'}`,
                    body: booking.description,
                },
            });
            await tx.bookingRequest.update({ where: { id: booking.id }, data: { customerId: customer.id } });
            return { customer, estimate };
        });

        res.status(StatusCodes.CREATED).json({ status: 'success', data: result });
    },
};
