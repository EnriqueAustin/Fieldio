import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { openSecret, sealSecret } from '../../utils/secret-box';
import { generateTotpSecret, matchTotp } from './totp';

const RECOVERY_CODE_COUNT = 8;

const passwordSchema = z.object({ password: z.string().min(1) });
const codeSchema = z.object({ code: z.string().min(6).max(20) });

const tidy = (code: string) => code.replace(/[\s-]/g, '').toLowerCase();
const hashCode = (code: string) => createHash('sha256').update(tidy(code)).digest('hex');
const newRecoveryCode = () => randomBytes(8).toString('hex').replace(/(.{4})(?=.)/g, '$1-');

const loadUser = async (userId: string) => {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError('User not found', StatusCodes.NOT_FOUND);
    return user;
};

const assertPassword = async (password: string, passwordHash: string) => {
    if (!(await bcrypt.compare(password, passwordHash))) {
        throw new AppError('Password is incorrect', StatusCodes.BAD_REQUEST);
    }
};

interface SecondFactorUser {
    id: string;
    twoFactorSecret: string | null;
    twoFactorRecoveryCodes: string[];
}

/** Checks an app or recovery code and uses it up, so an overheard code can't be replayed. */
export async function consumeSecondFactor(user: SecondFactorUser, rawCode: string): Promise<boolean> {
    const code = tidy(rawCode);
    if (/^\d{6}$/.test(code)) {
        const secret = openSecret(user.twoFactorSecret);
        const step = secret ? matchTotp(secret, code) : null;
        if (step === null) return false;
        const { count } = await prisma.user.updateMany({
            where: { id: user.id, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
            data: { twoFactorLastStep: step },
        });
        return count === 1;
    }

    const hash = hashCode(code);
    if (!user.twoFactorRecoveryCodes.includes(hash)) return false;
    const { count } = await prisma.user.updateMany({
        // Matching the exact list read stops two codes used at once from restoring each other.
        where: { id: user.id, twoFactorRecoveryCodes: { equals: user.twoFactorRecoveryCodes } },
        data: { twoFactorRecoveryCodes: user.twoFactorRecoveryCodes.filter((h) => h !== hash) },
    });
    return count === 1;
}

export const twoFactorService = {
    status: async (userId: string) => {
        const user = await loadUser(userId);
        return {
            enabled: Boolean(user.twoFactorEnabledAt),
            recoveryCodesLeft: user.twoFactorEnabledAt ? user.twoFactorRecoveryCodes.length : 0,
        };
    },

    /** Stores a secret that does nothing until `enable` proves the app has it. */
    setup: async (userId: string, raw: unknown) => {
        const { password } = passwordSchema.parse(raw);
        const user = await loadUser(userId);
        if (user.twoFactorEnabledAt) throw new AppError('Two-step sign-in is already on', StatusCodes.CONFLICT);
        await assertPassword(password, user.passwordHash);

        const secret = generateTotpSecret();
        await prisma.user.update({
            where: { id: userId },
            data: { twoFactorSecret: sealSecret(secret), twoFactorLastStep: null },
        });
        const label = encodeURIComponent(`Fieldio:${user.email}`);
        return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=Fieldio` };
    },

    enable: async (userId: string, raw: unknown) => {
        const { code } = codeSchema.parse(raw);
        const user = await loadUser(userId);
        if (user.twoFactorEnabledAt) throw new AppError('Two-step sign-in is already on', StatusCodes.CONFLICT);
        const secret = openSecret(user.twoFactorSecret);
        if (!secret) throw new AppError('Start the setup again', StatusCodes.CONFLICT);
        const step = matchTotp(secret, tidy(code));
        if (step === null) throw new AppError('That code is not right. Try the next one.', StatusCodes.BAD_REQUEST);

        const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
        await prisma.user.update({
            where: { id: userId },
            data: {
                twoFactorEnabledAt: new Date(),
                twoFactorLastStep: step,
                twoFactorRecoveryCodes: recoveryCodes.map(hashCode),
            },
        });
        return { recoveryCodes };
    },

    disable: async (userId: string, raw: unknown) => {
        const { password, code } = passwordSchema.merge(codeSchema).parse(raw);
        const user = await loadUser(userId);
        if (!user.twoFactorEnabledAt) throw new AppError('Two-step sign-in is already off', StatusCodes.CONFLICT);
        await assertPassword(password, user.passwordHash);
        if (!(await consumeSecondFactor(user, code))) {
            throw new AppError('That code is not right. Try the next one.', StatusCodes.BAD_REQUEST);
        }
        await prisma.user.update({
            where: { id: userId },
            data: {
                twoFactorSecret: null,
                twoFactorEnabledAt: null,
                twoFactorLastStep: null,
                twoFactorRecoveryCodes: [],
            },
        });
    },
};
