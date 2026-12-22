/** A staff member's name; technicians who sign in by phone may have no email to fall back on. */
export const personName = (
    person: { firstName?: string | null; lastName?: string | null; email?: string | null } | null | undefined,
    fallback = 'Team member',
): string => [person?.firstName, person?.lastName].filter(Boolean).join(' ') || person?.email || fallback;
