import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

const store = new AsyncLocalStorage<Date | null>();
const CLOCK_SKEW_MS = 2 * 60 * 1000;

function readTapTime(req: Request): Date | null {
    const at = new Date(req.get('X-Tapped-At') ?? NaN);
    return Number.isNaN(at.getTime()) || at.getTime() > Date.now() + CLOCK_SKEW_MS ? null : at;
}

/**
 * Makes the moment a field action was tapped available to the services behind it.
 * Routes that parse an upload must mount this after multer, whose stream callbacks lose the async context.
 */
export const tapTime = (req: Request, _res: Response, next: NextFunction) => store.run(readTapTime(req), next);

/** When the current field action was tapped, or null when it was not sent by the field queue. */
export const tappedAt = (): Date | null => store.getStore() ?? null;
