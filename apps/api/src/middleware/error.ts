import { Request, Response, NextFunction } from 'express';
import { StatusCodes } from 'http-status-codes';
import { ZodError } from 'zod';
import { MulterError } from 'multer';
import { logger } from '../utils/logger';
import { reportError } from '../instrument';

export class AppError extends Error {
    statusCode: number;
    isOperational: boolean;
    /** Lets a client react to one specific refusal without matching on the message. */
    code?: string;

    constructor(message: string, statusCode: number, isOperational = true, code?: string) {
        super(message);
        this.statusCode = statusCode;
        this.isOperational = isOperational;
        this.code = code;
        Error.captureStackTrace(this, this.constructor);
    }
}

export const errorHandler = (
    err: Error | AppError,
    req: Request,
    res: Response,
    next: NextFunction
) => {
    logger.error(err);
    const ctx = { method: req.method, path: req.route?.path ?? req.path, userId: (req as any).user?.userId, companyId: (req as any).user?.companyId };

    if (err instanceof AppError && err.isOperational) {
        if (err.statusCode >= 500) reportError(err, ctx);
        res.status(err.statusCode).json({
            status: 'error',
            message: err.message,
            ...(err.code ? { code: err.code } : {}),
        });
        return;
    }

    if (err instanceof ZodError) {
        res.status(StatusCodes.BAD_REQUEST).json({
            status: 'error',
            message: 'Validation failed',
            errors: err.errors.map((e) => ({
                field: e.path.join('.'),
                message: e.message,
            })),
        });
        return;
    }

    if (err instanceof MulterError) {
        const tooBig = err.code === 'LIMIT_FILE_SIZE';
        res.status(tooBig ? StatusCodes.REQUEST_TOO_LONG : StatusCodes.BAD_REQUEST).json({
            status: 'error',
            message: tooBig ? 'That file is too large' : 'The upload could not be read',
        });
        return;
    }

    // Generic fallback: an unexpected bug, so report it.
    reportError(err, ctx);
    res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
        status: 'error',
        message: 'Something went wrong',
    });
};
