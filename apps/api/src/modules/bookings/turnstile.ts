import { StatusCodes } from "http-status-codes";
import { config } from "../../config/env";
import { AppError } from "../../middleware/error";

const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ json(): Promise<any> }>;

/**
 * Rejects the request unless Cloudflare confirms the Turnstile token.
 * With no secret configured the check is off, so dev and tests work without keys.
 */
export async function assertHuman(
  token: string | undefined,
  remoteip: string | undefined,
  opts: { secret?: string; fetchImpl?: FetchLike } = {},
): Promise<void> {
  const secret = opts.secret ?? config.TURNSTILE_SECRET_KEY;
  if (!secret) return;
  if (!token)
    throw new AppError(
      'Please complete the "I am human" check.',
      StatusCodes.BAD_REQUEST,
    );

  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  let ok = false;
  try {
    const res = await fetchImpl(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, remoteip }),
      signal: AbortSignal.timeout(8000),
    });
    const result = await res.json();
    ok = result?.success === true;
  } catch {
    // Fail closed: an unverified anonymous request can trigger SMS sends.
    throw new AppError(
      "Could not verify the request. Please try again.",
      StatusCodes.SERVICE_UNAVAILABLE,
    );
  }
  if (!ok)
    throw new AppError(
      'The "I am human" check failed or expired. Please try again.',
      StatusCodes.BAD_REQUEST,
    );
}
