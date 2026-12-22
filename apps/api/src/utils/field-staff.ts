/** Prisma `where` for people who can be given jobs: technicians, and office staff who also work in the field. */
export const FIELD_STAFF = {
    OR: [{ role: 'TECHNICIAN' as const }, { worksInField: true }],
};
