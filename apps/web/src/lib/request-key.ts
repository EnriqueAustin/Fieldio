/**
 * Idempotency keys for money forms: sending the same thing again reuses the key,
 * so pressing the button after a lost reply can't record it twice. Call `done`
 * once the server has answered, so a genuine repeat later gets a new key.
 */
export function createRequestKeys(newKey: () => string = () => crypto.randomUUID()) {
    let last: { body: string; key: string } | null = null;
    return {
        keyFor: (payload: unknown): string => {
            const body = JSON.stringify(payload);
            if (last?.body !== body) last = { body, key: newKey() };
            return last.key;
        },
        done: () => {
            last = null;
        },
    };
}
