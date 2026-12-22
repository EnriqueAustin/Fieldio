import { Request, Response, NextFunction } from 'express';
import { StatusCodes } from 'http-status-codes';
import { prisma } from '@fieldio/database';
import { AppError } from './error';
import { isCurrentPassword, passwordVersion, verifyAccessToken } from '../utils/jwt';
import { mayActAs } from '../utils/session-role';
import { config } from '../config/env';

// Extend Express Request
declare global {
    namespace Express {
        interface AuthUser {
            userId: string;
            companyId: string;
            role: string;
        }

        interface Request {
            user?: AuthUser;
        }
    }
}

type SessionUserState = { status: string; role: string; worksInField: boolean; companyId: string; pv?: string } | null;

// Access tokens live 15 minutes, so the user's status is re-checked per request.
// The cache is per-process: another API instance sees a change within the TTL.
const SESSION_CACHE_TTL_MS = 30 * 1000;
const SESSION_CACHE_MAX = 5000;
const sessionCache = new Map<string, { state: SessionUserState; expiresAt: number }>();

/** Call whenever a user's status, role, company or password changes so the next request re-reads it. */
export const invalidateSessionUser = (userId: string) => {
    sessionCache.delete(userId);
};

const loadSessionUser = async (userId: string): Promise<SessionUserState> => {
    const cached = sessionCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) return cached.state;

    const row = await prisma.user.findUnique({
        where: { id: userId },
        select: { status: true, role: true, worksInField: true, companyId: true, passwordHash: true, pinHash: true },
    });
    const user = row && {
        status: row.status,
        role: row.role,
        worksInField: row.worksInField,
        companyId: row.companyId,
        pv: row.passwordHash ? passwordVersion(row.passwordHash, row.pinHash) : undefined,
    };
    if (sessionCache.size >= SESSION_CACHE_MAX) sessionCache.clear();
    sessionCache.set(userId, { state: user, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
    return user;
};

// Route tests mint tokens for users their mocked DB lacks, so the check is off in a
// process booted as NODE_ENV=test (boot-time config, not process.env, which some
// tests flip) unless FIELDIO_SESSION_CHECK=on.
const sessionCheckEnabled = () =>
    config.NODE_ENV !== 'test' || process.env.FIELDIO_SESSION_CHECK === 'on';

/**
 * Attaches req.user for a valid, still-current session. A token whose user was
 * deactivated or deleted, or who may no longer act in that role or company, is
 * treated as anonymous: protected routes 401 and the client refreshes, which
 * either issues a token with the new role or signs an inactive user out.
 */
export const deserializeUser = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return next();
    }

    const [scheme, token] = authHeader.split(' ');
    if (scheme !== 'Bearer' || !token) {
        return next();
    }

    const decoded = verifyAccessToken(token);
    if (!decoded) {
        return next();
    }

    if (!sessionCheckEnabled()) {
        req.user = decoded;
        return next();
    }

    try {
        const current = await loadSessionUser(decoded.userId);
        if (
            current &&
            current.status === 'ACTIVE' &&
            mayActAs(current, decoded.role) &&
            current.companyId === decoded.companyId &&
            isCurrentPassword(decoded, current.pv)
        ) {
            req.user = decoded;
        }
        next();
    } catch (err) {
        next(err);
    }
};

export const requireUser = (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    if (!req.user) {
        return next(
            new AppError('You must be logged in', StatusCodes.UNAUTHORIZED)
        );
    }
    next();
};

export const restrictTo = (...roles: string[]) => {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return next(
                new AppError(
                    'You do not have permission to perform this action',
                    StatusCodes.FORBIDDEN
                )
            );
        }
        next();
    };
};
