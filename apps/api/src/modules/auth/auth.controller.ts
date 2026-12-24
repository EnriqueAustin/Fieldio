import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { authService } from './auth.service';
import { pinService } from './pin.service';
import { twoFactorService } from './two-factor.service';
import { config } from '../../config/env';
import { AppError } from '../../middleware/error';

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

const toSessionUser = (user: {
    id: string;
    email: string | null;
    phone?: string | null;
    pinHash?: string | null;
    worksInField?: boolean;
    passwordIsTemporary?: boolean;
    firstName?: string | null;
    lastName?: string | null;
    role: string;
    companyId: string;
    company: { name: string };
}, sessionRole: string = user.role) => ({
    id: user.id,
    email: user.email,
    phone: user.phone ?? null,
    hasPin: Boolean(user.pinHash),
    passwordIsTemporary: Boolean(user.passwordIsTemporary),
    firstName: user.firstName,
    lastName: user.lastName,
    name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email?.split('@')[0] || 'Technician',
    // The view this session is in; `homeRole` is the role the person holds.
    role: sessionRole,
    homeRole: user.role,
    canSwitchView: user.role !== 'TECHNICIAN' && Boolean(user.worksInField),
    companyId: user.companyId,
    companyName: user.company.name,
});

type OpenedSession = {
    user: Parameters<typeof toSessionUser>[0];
    accessToken: string;
    refreshToken: string;
    sessionRole: string;
};

const sendSession = (res: Response, session: OpenedSession) => {
    res.cookie('refreshToken', session.refreshToken, COOKIE_OPTIONS);
    res.status(StatusCodes.OK).json({
        status: 'success',
        data: { accessToken: session.accessToken, user: toSessionUser(session.user, session.sessionRole) },
    });
};

export const authController = {
    register: async (req: Request, res: Response) => {
        const { user, company } = await authService.register(req.body);
        res.status(StatusCodes.CREATED).json({
            status: 'success',
            data: {
                company: { id: company.id, name: company.name },
                user: {
                    id: user.id,
                    email: user.email,
                    firstName: user.firstName,
                    lastName: user.lastName,
                    role: user.role,
                },
            },
        });
    },

    login: async (req: Request, res: Response) => {
        const result = await authService.login(req.body);
        if ('twoFactorRequired' in result) {
            res.status(StatusCodes.OK).json({ status: 'success', data: { twoFactorRequired: true } });
            return;
        }
        const { user, accessToken, refreshToken, sessionRole } = result;

        sendSession(res, { user, accessToken, refreshToken, sessionRole });
    },

    refresh: async (req: Request, res: Response) => {
        const refreshToken = req.cookies?.refreshToken;
        if (!refreshToken) {
            throw new AppError('Session expired', StatusCodes.UNAUTHORIZED);
        }

        const { user, accessToken, refreshToken: rotatedRefreshToken, sessionRole } =
            await authService.refreshSession(refreshToken);

        sendSession(res, { user, accessToken, refreshToken: rotatedRefreshToken, sessionRole });
    },

    forgotPassword: async (req: Request, res: Response) => {
        await authService.requestPasswordReset(req.body);
        // Always the same answer, whether or not the address is on file.
        res.status(StatusCodes.OK).json({
            status: 'success',
            message: 'If that email is registered, a reset link is on its way.',
        });
    },

    resetPassword: async (req: Request, res: Response) => {
        await authService.resetPassword(req.body);
        res.clearCookie('refreshToken', COOKIE_OPTIONS);
        res.status(StatusCodes.OK).json({
            status: 'success',
            message: 'Password updated. Sign in with your new password.',
        });
    },

    acceptInvite: async (req: Request, res: Response) => {
        const { user, accessToken, refreshToken, sessionRole } = await authService.acceptInvite(req.body);

        sendSession(res, { user, accessToken, refreshToken, sessionRole });
    },

    changePassword: async (req: Request, res: Response) => {
        const { accessToken, refreshToken } = await authService.changePassword(
            req.user!.userId, req.body, req.user!.role,
        );
        res.cookie('refreshToken', refreshToken, COOKIE_OPTIONS);
        res.status(StatusCodes.OK).json({ status: 'success', message: 'Password updated.', data: { accessToken } });
    },

    switchView: async (req: Request, res: Response) => {
        const current = req.cookies?.refreshToken;
        if (!current) throw new AppError('Session expired', StatusCodes.UNAUTHORIZED);
        sendSession(res, await authService.switchView(current, req.body));
    },

    loginPin: async (req: Request, res: Response) => {
        sendSession(res, await pinService.login(req.body));
    },

    setPin: async (req: Request, res: Response) => {
        sendSession(res, await pinService.setPin(req.body));
    },

    changePin: async (req: Request, res: Response) => {
        const { accessToken, refreshToken } = await pinService.changePin(req.user!.userId, req.body);
        res.cookie('refreshToken', refreshToken, COOKIE_OPTIONS);
        res.status(StatusCodes.OK).json({ status: 'success', message: 'PIN updated.', data: { accessToken } });
    },

    twoFactorStatus: async (req: Request, res: Response) => {
        const data = await twoFactorService.status(req.user!.userId);
        res.status(StatusCodes.OK).json({ status: 'success', data });
    },

    twoFactorSetup: async (req: Request, res: Response) => {
        const data = await twoFactorService.setup(req.user!.userId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data });
    },

    twoFactorEnable: async (req: Request, res: Response) => {
        const data = await twoFactorService.enable(req.user!.userId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data });
    },

    twoFactorDisable: async (req: Request, res: Response) => {
        await twoFactorService.disable(req.user!.userId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },

    logout: async (req: Request, res: Response) => {
        const refreshToken = req.cookies?.refreshToken;
        await authService.logout(refreshToken);
        res.clearCookie('refreshToken', COOKIE_OPTIONS);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
};
