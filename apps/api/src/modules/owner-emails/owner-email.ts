import { prisma } from '@fieldio/database';
import { emailService, type OwnerMessage } from '../../services/notifications/email.service';

const MAX_ATTEMPTS = 2;

export const activeOwners = (companyId: string) =>
    prisma.user.findMany({
        where: { companyId, role: 'ADMIN', status: 'ACTIVE', email: { not: null } },
        select: { id: true, email: true, firstName: true, weeklySummaryEmail: true },
    });

export const greeting = (firstName: string | null) => [{ text: `Hi${firstName?.trim() ? ` ${firstName.trim()}` : ''},` }];

/**
 * Sends one owner one email per kind and period. The row is written before the send, so an
 * email cut off by a restart is never repeated; a refused one is tried once more.
 * `compose` returns null when there is nothing worth sending.
 */
export async function sendOwnerEmailOnce(
    to: { id: string; email: string; companyId: string },
    kind: string,
    period: string,
    compose: () => Promise<OwnerMessage | null>,
): Promise<boolean> {
    const earlier = await prisma.ownerEmail.findFirst({ where: { userId: to.id, kind, period } });
    if (earlier && (earlier.status !== 'FAILED' || earlier.attempts >= MAX_ATTEMPTS)) return false;

    const message = await compose();
    const status = message ? 'SENDING' : 'SKIPPED';
    let id: string;
    if (earlier) {
        const { count } = await prisma.ownerEmail.updateMany({
            where: { id: earlier.id, status: 'FAILED', attempts: earlier.attempts },
            data: { status, attempts: earlier.attempts + 1 },
        });
        if (count === 0) return false;
        id = earlier.id;
    } else {
        try {
            const row = await prisma.ownerEmail.create({ data: { companyId: to.companyId, userId: to.id, kind, period, status, attempts: 1 } });
            id = row.id;
        } catch (err: any) {
            if (err?.code === 'P2002') return false;
            throw err;
        }
    }
    if (!message) return false;

    const { ok } = await emailService.sendToOwner(to.email, message, kind, to.companyId);
    await prisma.ownerEmail.update({ where: { id }, data: { status: ok ? 'SENT' : 'FAILED' } });
    return ok;
}
