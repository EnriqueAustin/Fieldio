const TOKEN_PATH = /(\/(?:public\/payments\/invoices|public\/certificates|public\/portal|public\/track|portal|pay|track)\/)[^/?#\s]+/g;
const TOKEN_QUERY = /([?&][^=&#]*token=)[^&#\s]+/gi;

/** Private links carry their access token in the URL, so it must never reach the logs. */
export const maskLinkTokens = (url: string) =>
    url.replace(TOKEN_PATH, '$1[REDACTED]').replace(TOKEN_QUERY, '$1[REDACTED]');

type LoggedRequest = { url?: string; query?: unknown; params?: unknown; headers?: Record<string, unknown> };

/** pino-http `req` serializer: query and params repeat the token, so both are dropped. */
export const maskedRequest = (req: LoggedRequest) => {
    const { query: _query, params: _params, ...rest } = req;
    const headers = rest.headers && { ...rest.headers };
    if (typeof headers?.referer === 'string') headers.referer = maskLinkTokens(headers.referer);
    return { ...rest, ...(rest.url ? { url: maskLinkTokens(rest.url) } : {}), ...(headers ? { headers } : {}) };
};
