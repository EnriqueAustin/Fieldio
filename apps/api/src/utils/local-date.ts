import { StatusCodes } from 'http-status-codes';
import { AppError } from '../middleware/error';
import { toZonedInstant } from './date-range';
import { endOfDayInTimeZone, zonedParts } from './timezone';

/** yyyy-mm-dd of the instant's calendar day in the zone. */
export const localDateString = (date: Date, tz: string): string => {
    const p = zonedParts(date, tz);
    return [String(p.year).padStart(4, '0'), String(p.month).padStart(2, '0'), String(p.day).padStart(2, '0')].join('-');
};

/**
 * When money was received, from the office's "Date received". A date without a time is
 * that local day; today's date keeps the current time so today's entries stay in order.
 */
export const resolveReceivedAt = (value: string | undefined, tz: string, now = new Date()): Date => {
    if (!value || value === localDateString(now, tz)) return now;
    const received = toZonedInstant(value, tz, false);
    if (received.getTime() > endOfDayInTimeZone(now, tz).getTime()) {
        throw new AppError("The date received can't be in the future", StatusCodes.BAD_REQUEST);
    }
    return received;
};
