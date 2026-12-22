import { createHmac, randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config/env';

export type SessionTokenPayload = {
    userId: string;
    companyId: string;
    role: string;
    /** Fingerprint of the password the session was opened with; see passwordVersion. */
    pv?: string;
    /** The sign-in this token belongs to; stays the same as tokens are refreshed. */
    sid?: string;
};

/** Changes whenever the password or PIN does, so tokens issued before a change stop working. */
export const passwordVersion = (passwordHash: string, pinHash?: string | null) =>
    createHmac('sha256', config.JWT_SECRET).update(passwordHash + (pinHash ?? '')).digest('hex').slice(0, 16);

/** Tokens signed before `pv` existed carry none and simply run out. */
export const isCurrentPassword = (token: SessionTokenPayload, currentVersion: string | undefined) =>
    token.pv === undefined || token.pv === currentVersion;

export const signAccessToken = (payload: SessionTokenPayload) => {
    return jwt.sign(payload, config.JWT_SECRET, { expiresIn: '15m' });
};

// The id keeps two tokens signed in the same second distinct, so ending one session can't be undone by the other.
export const signRefreshToken = (payload: SessionTokenPayload) => {
    return jwt.sign(payload, config.JWT_REFRESH_SECRET, { expiresIn: '7d', jwtid: randomUUID() });
};

export const verifyAccessToken = (token: string): SessionTokenPayload | null => {
    try {
        return jwt.verify(token, config.JWT_SECRET) as SessionTokenPayload;
    } catch (error) {
        return null;
    }
};

export const verifyRefreshToken = (token: string): SessionTokenPayload | null => {
    try {
        return jwt.verify(token, config.JWT_REFRESH_SECRET) as SessionTokenPayload;
    } catch (error) {
        return null;
    }
};
