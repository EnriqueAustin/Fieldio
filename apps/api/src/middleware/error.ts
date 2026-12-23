import { Request, Response, NextFunction } from 'express';
import { StatusCodes } from 'http-status-codes';
import { ZodError, defaultErrorMap, type ZodIssue } from 'zod';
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

const fieldLabel = (path: (string | number)[]) => {
    const name = [...path].reverse().find((p): p is string => typeof p === 'string');
    if (!name) return 'the details you entered';
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
    const row = path.find((p): p is number => typeof p === 'number');
    return row === undefined ? words : `${words} (line ${row + 1})`;
};

/** One sentence a person can act on. Messages written in a schema are shown as they are. */
const validationMessage = (err: ZodError) => {
    const issue: ZodIssue | undefined = err.issues[0];
    if (!issue) return 'Please check the details and try again';
    const isDefault = issue.message === defaultErrorMap(issue, { data: undefined, defaultError: '' }).message || issue.message === 'Required';
    return isDefault ? `Please check ${fieldLabel(issue.path)}: ${issue.message.toLowerCase()}` : issue.message;
};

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
            message: validationMessage(err),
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
