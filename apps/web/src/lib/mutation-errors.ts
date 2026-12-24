interface FailedMutation {
    options: { onError?: unknown };
    meta?: Record<string, unknown>;
}

/**
 * A failed save the user would otherwise never hear about. Mutations that report
 * their own error (an onError, or an inline message marked with meta.inlineError)
 * and queued field actions (shown in the outbox) are left alone.
 */
export const needsDefaultErrorToast = (mutation: FailedMutation, isFieldAction: boolean): boolean =>
    !isFieldAction && !mutation.options.onError && mutation.meta?.inlineError !== true;
