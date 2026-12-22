// A dispatcher who nudges a job several times in a row should not buzz the
// tech's phone each time: the first change goes out at once, further changes
// inside the window collapse into one follow-up that carries the final state.

// Off under test so existing suites that move one job repeatedly see every send.
const DEFAULT_WINDOW_MS = process.env.NODE_ENV === "test" ? 0 : 20_000;

type Send = () => Promise<unknown>;
type Entry = { timer: NodeJS.Timeout; pending: Send | null };

const entries = new Map<string, Entry>();
let windowMs = DEFAULT_WINDOW_MS;

/** Tests turn coalescing off (0) so each call sends; production keeps the default. */
export function setNotifyCoalesceWindow(ms: number) {
  windowMs = ms;
}

export function resetNotifyCoalescing() {
  entries.forEach((e) => clearTimeout(e.timer));
  entries.clear();
  windowMs = DEFAULT_WINDOW_MS;
}

const startWindow = (onExpire: () => void): NodeJS.Timeout => {
  const timer = setTimeout(onExpire, windowMs);
  // Never keep the process alive just to deliver a trailing push.
  timer.unref();
  return timer;
};

function expire(key: string, onError: (err: unknown) => void) {
  const entry = entries.get(key);
  if (!entry) return;
  const pending = entry.pending;
  if (!pending) {
    entries.delete(key);
    return;
  }
  entry.pending = null;
  entry.timer = startWindow(() => expire(key, onError));
  pending().catch(onError);
}

/**
 * Runs `send` now when nothing was sent for `key` in the last window; otherwise
 * keeps only the latest `send` and runs it when the window ends.
 */
export async function sendCoalesced(
  key: string,
  send: Send,
  onError: (err: unknown) => void,
): Promise<void> {
  if (windowMs <= 0) {
    await send();
    return;
  }
  const existing = entries.get(key);
  if (existing) {
    existing.pending = send;
    return;
  }
  entries.set(key, {
    timer: startWindow(() => expire(key, onError)),
    pending: null,
  });
  await send();
}
