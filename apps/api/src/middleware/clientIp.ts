import { isIP } from 'net';
import type { NextFunction, Request, Response } from 'express';

/**
 * Takes the client IP from a header set by the one proxy in front of the API,
 * for example `cf-connecting-ip` behind a Cloudflare Tunnel, so rate limits and
 * logs see the customer rather than the tunnel. With no header configured it
 * does nothing and `req.ip` keeps coming from Express's `trust proxy` setting.
 *
 * Only configure it when the API can't be reached except through that proxy
 * (docker-compose.laptop.yml binds the API to 127.0.0.1); otherwise any caller
 * could send the header and pick their own IP.
 */
export const clientIpFromHeader = (header?: string) => {
    const name = header?.trim().toLowerCase();
    return (req: Request, _res: Response, next: NextFunction) => {
        if (name) {
            const raw = req.headers[name];
            const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
            if (value && isIP(value)) {
                // req.ip is a getter on Express's request prototype; shadow it on this request.
                Object.defineProperty(req, 'ip', { value, configurable: true, enumerable: true });
            }
        }
        next();
    };
};
