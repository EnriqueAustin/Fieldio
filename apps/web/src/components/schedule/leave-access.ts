const LEAVE_MANAGERS = ["ADMIN", "OFFICE", "DISPATCHER"];

/** Mirrors the roles the time-off API accepts for booking leave. */
export const canBookLeave = (role?: string | null): boolean => !!role && LEAVE_MANAGERS.includes(role);
