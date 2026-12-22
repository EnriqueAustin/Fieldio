import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { config } from '../../config/env';
import { AppError } from '../../middleware/error';
import { invalidateSessionUser } from '../../middleware/auth';
import { toLoginPhone } from '../../utils/phone';
import { authService, hashToken, BCRYPT_ROUNDS, NO_ACCOUNT_HASH } from './auth.service';

const MAX_WRONG_PINS = 5;
const LOCK_MS = 15 * 60 * 1000;
const NEW_PERSON_LINK_DAYS = 7;
const RESET_LINK_DAYS = 1;

// One message for every refusal, so it never reveals whether a number has an account or is locked.
const WRONG_PIN_MESSAGE = 'That number and PIN do not match. After 5 wrong tries the PIN is locked for 15 minutes.';
const INVALID_LINK_MESSAGE = 'This link has expired or was already used. Ask your office to send a new one.';

const isGuessable = (pin: string) => {
    const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
    return steps.every((s) => s === steps[0] && Math.abs(s) <= 1);
};

const pinRule = z
    .string()
    .regex(/^\d{6}$/, 'The PIN must be 6 digits')
    .refine((pin) => !isGuessable(pin), 'That PIN is too easy to guess, for example 123456 or 111111');

const loginSchema = z.object({ phone: z.string().max(30), pin: z.string().max(12) });
const setPinSchema = z.object({ token: z.string().min(32).max(200), pin: pinRule });
const changePinSchema = z.object({ currentPin: z.string().max(12), newPin: pinRule });

/**
 * Counts the attempt before checking the PIN, in one conditional update, so
 * parallel guesses can't slip past the limit. False while the PIN is locked.
 */
async function claimAttempt(userId: string): Promise<boolean> {
    const now = new Date();
    await prisma.user.updateMany({
        where: { id: userId, pinLockedUntil: { lte: now } },
        data: { pinFailedCount: 0, pinLockedUntil: null },
    });
    const claimed = await prisma.user.updateMany({
        where: { id: userId, pinLockedUntil: null, pinFailedCount: { lt: MAX_WRONG_PINS } },
        data: { pinFailedCount: { increment: 1 } },
    });
    if (claimed.count === 1) return true;
    await prisma.user.updateMany({
        where: { id: userId, pinLockedUntil: null },
        data: { pinLockedUntil: new Date(now.getTime() + LOCK_MS) },
    });
    return false;
}

async function checkPin(user: { id: string; pinHash: string | null } | null, pin: string): Promise<boolean> {
    const mayTry = user?.pinHash ? await claimAttempt(user.id) : false;
    const matches = await bcrypt.compare(pin, user?.pinHash ?? NO_ACCOUNT_HASH);
    if (!user || !mayTry) return false;
    if (matches) {
        await prisma.user.update({ where: { id: user.id }, data: { pinFailedCount: 0, pinLockedUntil: null } });
        return true;
    }
    await prisma.user.updateMany({
        where: { id: user.id, pinLockedUntil: null, pinFailedCount: { gte: MAX_WRONG_PINS } },
        data: { pinLockedUntil: new Date(Date.now() + LOCK_MS) },
    });
    return false;
}

export const pinService = {
    /**
     * Phone + PIN sign-in. Technicians only: six digits is enough for one
     * person's own jobs, not for an office login that sees money and customers.
     */
    login: async (raw: unknown) => {
        const { phone, pin } = loginSchema.parse(raw);
        const number = toLoginPhone(phone);
        const user = number
            ? await prisma.user.findUnique({ where: { phone: number }, include: { company: true } })
            : null;
        const eligible = user && user.role === 'TECHNICIAN' && !user.twoFactorEnabledAt ? user : null;
        if (!(await checkPin(eligible, pin)) || !eligible) {
            throw new AppError(WRONG_PIN_MESSAGE, StatusCodes.UNAUTHORIZED);
        }
        if (eligible.status !== 'ACTIVE') throw new AppError('Account is inactive', StatusCodes.FORBIDDEN);
        return { user: eligible, ...(await authService.startSession(eligible)) };
    },

    /**
     * A single-use link to choose a PIN, for the office to send on WhatsApp from
     * their own phone. Voids any earlier link. A working PIN keeps working until
     * the new one is chosen.
     */
    createLink: async (userId: string, companyId: string) => {
        const user = await prisma.user.findFirst({ where: { id: userId, companyId }, include: { company: true } });
        if (!user) throw new AppError('User not found', StatusCodes.NOT_FOUND);
        if (user.role !== 'TECHNICIAN') {
            throw new AppError('Only technicians sign in with a phone number and PIN', StatusCodes.CONFLICT);
        }
        if (!user.phone) throw new AppError('Add their cellphone number first', StatusCodes.CONFLICT);
        if (user.status === 'INACTIVE') throw new AppError('Reactivate this person first', StatusCodes.CONFLICT);
        if (user.twoFactorEnabledAt) {
            throw new AppError('This person uses two-step sign-in with their email, so they cannot use a PIN', StatusCodes.CONFLICT);
        }

        const days = user.status === 'INVITED' ? NEW_PERSON_LINK_DAYS : RESET_LINK_DAYS;
        const rawToken = crypto.randomBytes(32).toString('hex');
        await prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
        await prisma.passwordResetToken.create({
            data: {
                userId,
                kind: 'PIN',
                tokenHash: hashToken(rawToken),
                expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
            },
        });

        const link = `${config.WEB_URL}/set-pin?token=${rawToken}`;
        const message = [
            `Hi ${user.firstName || 'there'}, this is your Fieldio sign-in for ${user.company.name}.`,
            `Open this link on your phone and choose a 6-digit PIN: ${link}`,
            `It works once and expires in ${days === 1 ? '24 hours' : `${days} days`}. Please don't forward it.`,
        ].join('\n\n');
        return {
            link,
            phone: user.phone,
            whatsappUrl: `https://wa.me/${user.phone.replace('+', '')}?text=${encodeURIComponent(message)}`,
            expiresInDays: days,
        };
    },

    /** Uses a PIN link: saves the PIN, activates a new person and signs them in. */
    setPin: async (raw: unknown) => {
        const { token, pin } = setPinSchema.parse(raw);
        const stored = await prisma.passwordResetToken.findUnique({
            where: { tokenHash: hashToken(token) },
            include: { user: true },
        });
        const valid =
            stored &&
            stored.kind === 'PIN' &&
            !stored.usedAt &&
            stored.expiresAt > new Date() &&
            stored.user.role === 'TECHNICIAN' &&
            !stored.user.twoFactorEnabledAt &&
            stored.user.status !== 'INACTIVE';
        if (!valid) throw new AppError(INVALID_LINK_MESSAGE, StatusCodes.BAD_REQUEST);

        const pinHash = await bcrypt.hash(pin, BCRYPT_ROUNDS);
        await prisma.$transaction(async (tx) => {
            const claimed = await tx.passwordResetToken.updateMany({
                where: { id: stored.id, usedAt: null },
                data: { usedAt: new Date() },
            });
            const saved = await tx.user.updateMany({
                where: { id: stored.userId, role: 'TECHNICIAN', twoFactorEnabledAt: null, status: { in: ['INVITED', 'ACTIVE'] } },
                data: { pinHash, pinFailedCount: 0, pinLockedUntil: null, status: 'ACTIVE' },
            });
            if (claimed.count !== 1 || saved.count !== 1) {
                throw new AppError(INVALID_LINK_MESSAGE, StatusCodes.BAD_REQUEST);
            }
        });
        invalidateSessionUser(stored.userId);
        // A new PIN usually means a lost phone or a forgotten PIN: sign the old device out.
        await authService.revokeAllUserTokens(stored.userId);

        const user = await prisma.user.findUnique({ where: { id: stored.userId }, include: { company: true } });
        if (!user) throw new AppError(INVALID_LINK_MESSAGE, StatusCodes.BAD_REQUEST);
        return { user, ...(await authService.startSession(user)) };
    },

    /** Signs out the person's other devices and returns a fresh session for this one. */
    changePin: async (userId: string, raw: unknown) => {
        const { currentPin, newPin } = changePinSchema.parse(raw);
        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user?.pinHash) throw new AppError('You do not have a PIN to change', StatusCodes.CONFLICT);
        if (!(await checkPin(user, currentPin))) {
            throw new AppError(
                'Your current PIN is not right. After 5 wrong tries it is locked for 15 minutes.',
                StatusCodes.BAD_REQUEST,
            );
        }
        const pinHash = await bcrypt.hash(newPin, BCRYPT_ROUNDS);
        await prisma.user.update({ where: { id: userId }, data: { pinHash } });
        return authService.restartSessions({ ...user, pinHash });
    },
};
