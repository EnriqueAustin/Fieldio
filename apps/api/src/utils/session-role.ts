type RoleHolder = { role: string; worksInField?: boolean | null };

/**
 * The role a session acts with. Someone who does office and field work holds one
 * login; in the field view their session carries TECHNICIAN, so every technician
 * rule (own jobs only, no prices) applies on the server, not just on screen.
 */
export const sessionRole = (user: RoleHolder, requested?: string): string =>
    requested === 'TECHNICIAN' && user.worksInField ? 'TECHNICIAN' : user.role;

/** Whether a token's role still matches what the user may act as. */
export const mayActAs = (user: RoleHolder, tokenRole: string): boolean => sessionRole(user, tokenRole) === tokenRole;
