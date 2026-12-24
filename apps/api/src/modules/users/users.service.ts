import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { assertOwned } from '../../utils/ownership';
import { z } from 'zod';
import { pushService } from '../push/push.service';
import { authService } from '../auth/auth.service';
import { pinService } from '../auth/pin.service';
import { plansService } from '../plans/plans.service';
import { toLoginPhone } from '../../utils/phone';
import { invalidateSessionUser } from '../../middleware/auth';
import { socketService } from '../../services/socket.service';

const loginPhone = z.string().max(30).transform((value, ctx) => {
    const phone = toLoginPhone(value);
    if (!phone) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a cellphone number, for example 082 123 4567' });
        return z.NEVER;
    }
    return phone;
});

const createUserSchema = z.object({
    // A technician needs an email or a phone number; everyone else needs an email.
    email: z.string().email().optional(),
    phone: loginPhone.optional(),
    worksInField: z.boolean().optional(),
    // Leave out to invite: the person sets their own password (email) or PIN (phone).
    password: z.string().min(8).optional(),
    role: z.enum(['ADMIN', 'DISPATCHER', 'OFFICE', 'TECHNICIAN', 'CSR', 'SALES', 'ACCOUNTANT']),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    branchId: z.string().uuid().optional().nullable(),
    skills: z.array(z.string()).optional(),
});

const updateUserSchema = z.object({
    // Only to give an email to someone who has none; an existing login email is never changed here.
    email: z.string().email().optional(),
    phone: loginPhone.nullable().optional(),
    worksInField: z.boolean().optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    role: z.enum(['ADMIN', 'DISPATCHER', 'OFFICE', 'TECHNICIAN', 'CSR', 'SALES', 'ACCOUNTANT']).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    branchId: z.string().uuid().optional().nullable(),
    skills: z.array(z.string()).optional(),
    // Capability flag stored inside the user's `permissions` JSON, not a column.
    canIssueCoC: z.boolean().optional(),
    // What an hour of this person costs the company (wage + overheads), used
    // for job costing. Admin-only to set; never shown to non-finance roles.
    hourlyCost: z.number().min(0).max(100000).nullable().optional(),
});

const userListSelect = {
    id: true,
    email: true,
    phone: true,
    pinHash: true,
    worksInField: true,
    firstName: true,
    lastName: true,
    role: true,
    status: true,
    branchId: true,
    skills: true,
    permissions: true,
    createdAt: true,
};

const userSummarySelect = {
    id: true,
    email: true,
    phone: true,
    pinHash: true,
    worksInField: true,
    firstName: true,
    lastName: true,
    role: true,
    status: true,
    branchId: true,
    skills: true,
    permissions: true,
};

/** Never sends the PIN hash out, only whether there is one. */
const toStaffView = <T extends { pinHash: string | null }>({ pinHash, ...user }: T) => ({ ...user, hasPin: Boolean(pinHash) });

const badRequest = (message: string) => new AppError(message, StatusCodes.BAD_REQUEST);

async function assertLoginFree(companyId: string, login: { email?: string; phone?: string | null }) {
    const refuse = (holder: { companyId: string }, what: string) => {
        throw new AppError(
            holder.companyId === companyId
                ? `Someone in your team already uses this ${what}`
                : "We couldn't save these login details. Check them, or contact Fieldio support.",
            StatusCodes.CONFLICT,
        );
    };
    const byEmail = login.email ? await prisma.user.findUnique({ where: { email: login.email } }) : null;
    if (byEmail) refuse(byEmail, 'email address');
    const byPhone = login.phone ? await prisma.user.findUnique({ where: { phone: login.phone } }) : null;
    if (byPhone) refuse(byPhone, 'cellphone number');
}

export const userService = {
    findAll: async (companyId: string, includeCost = false) => {
        const users = await prisma.user.findMany({
            where: { companyId },
            select: { ...userListSelect, hourlyCost: includeCost },
        });
        return users.map((u) => ({
            ...toStaffView(u),
            ...(includeCost ? { hourlyCost: u.hourlyCost == null ? null : Number(u.hourlyCost) } : {}),
        }));
    },

    create: async (companyId: string, raw: unknown) => {
        const input = createUserSchema.parse(raw);
        const isTech = input.role === 'TECHNICIAN';
        if (input.phone && !isTech) throw badRequest('Only technicians sign in with a phone number and PIN');
        if (!input.email && !input.phone) {
            throw badRequest(isTech ? 'Add a cellphone number or an email address' : 'Add an email address');
        }
        if (!input.email && !input.firstName?.trim()) throw badRequest('Add their first name');

        await assertLoginFree(companyId, input);
        await assertOwned(companyId, { branchId: input.branchId });

        const invite = !input.password;
        // An invited user gets an unguessable placeholder hash until they accept.
        const hashedPassword = await bcrypt.hash(input.password ?? crypto.randomBytes(32).toString('hex'), 12);

        const user = await plansService.takeSeat(companyId, (tx) => tx.user.create({
            data: {
                email: input.email ?? null,
                phone: input.phone ?? null,
                worksInField: !isTech && input.worksInField === true,
                passwordHash: hashedPassword,
                passwordIsTemporary: !invite,
                firstName: input.firstName,
                lastName: input.lastName,
                role: input.role,
                companyId,
                branchId: input.branchId ?? null,
                skills: input.skills ?? [],
                status: invite ? 'INVITED' : 'ACTIVE',
            },
            select: userSummarySelect,
        }));

        const view = toStaffView(user);
        if (!invite) return { user: view, inviteSent: false };
        if (input.phone) return { user: view, inviteSent: false, pinLink: await pinService.createLink(user.id, companyId) };
        const { sent } = await authService.sendInvite(user.id);
        return { user: view, inviteSent: sent };
    },

    resendInvite: async (userId: string, companyId: string) => {
        const user = await prisma.user.findFirst({ where: { id: userId, companyId } });
        if (!user) throw new AppError('User not found', StatusCodes.NOT_FOUND);
        if (user.status !== 'INVITED') {
            throw new AppError('This person has already accepted their invite', StatusCodes.CONFLICT);
        }
        const { sent } = await authService.sendInvite(user.id);
        return { inviteSent: sent };
    },

    update: async (userId: string, companyId: string, raw: unknown) => {
        const input = updateUserSchema.parse(raw);
        const user = await prisma.user.findFirst({
            where: { id: userId, companyId },
        });

        if (!user) {
            throw new AppError('User not found', StatusCodes.NOT_FOUND);
        }

        const role = input.role ?? user.role;
        const isTech = role === 'TECHNICIAN';
        const email = user.email ?? input.email ?? null;
        const phone = input.phone === undefined ? user.phone : input.phone;
        if (input.email && user.email && input.email !== user.email) {
            throw badRequest('A login email cannot be changed here');
        }
        if (input.phone && !isTech) throw badRequest('Only technicians sign in with a phone number and PIN');
        // Only when the edit touches how they sign in, so other edits to an old record never start failing.
        const loginChanged = role !== user.role || phone !== user.phone;
        if (loginChanged && !isTech && !email) throw badRequest('Add an email address first: office logins need one');
        if (loginChanged && isTech && !email && !phone) {
            throw badRequest('Keep a cellphone number or add an email address so they can sign in');
        }
        if (!email && input.firstName !== undefined && !input.firstName.trim()) throw badRequest('Add their first name');

        await assertLoginFree(companyId, {
            email: user.email ? undefined : input.email,
            phone: phone !== user.phone ? phone : undefined,
        });
        await assertOwned(companyId, { branchId: input.branchId });

        const { canIssueCoC, ...rest } = input;
        const data: Record<string, unknown> = { ...rest };
        if (isTech && (user.worksInField || input.worksInField)) data.worksInField = false;
        // A PIN is only good enough for a technician's own jobs, so it goes when the role or the number does.
        const dropPin = Boolean(user.pinHash) && (!isTech || !phone);
        if (dropPin) data.pinHash = null;
        // Merge the CoC capability into the existing permissions JSON so other
        // capabilities aren't clobbered.
        if (canIssueCoC !== undefined) {
            const current = (user.permissions as Record<string, unknown> | null) ?? {};
            data.permissions = { ...current, canIssueCoC };
        }

        const save = (db: Prisma.TransactionClient) =>
            db.user.update({ where: { id: userId }, data, select: userSummarySelect });
        const reactivating = input.status === 'ACTIVE' && user.status === 'INACTIVE';
        const updated = reactivating ? await plansService.takeSeat(companyId, save) : await save(prisma);
        if (data.status === 'INACTIVE') {
            await authService.revokeUserAccess(userId);
            // A deactivated user's phones must stop getting job alerts.
            await pushService.removeAllForUser(userId, companyId);
        }
        invalidateSessionUser(userId);
        if (dropPin) await authService.endSessions({ userId });
        // Socket rooms are keyed by role, so a role or view change needs a fresh handshake.
        const viewChanged = updated.role !== user.role || updated.worksInField !== user.worksInField;
        if (viewChanged || dropPin) socketService.disconnectUser(userId);
        return toStaffView(updated);
    },

    updateSkills: async (userId: string, companyId: string, skills: string[]) => {
        const user = await prisma.user.findFirst({ where: { id: userId, companyId } });
        if (!user) throw new AppError('User not found', StatusCodes.NOT_FOUND);
        const clean = Array.from(new Set(skills.map((s) => s.trim()).filter(Boolean)));
        return toStaffView(
            await prisma.user.update({
                where: { id: userId },
                data: { skills: clean },
                select: userSummarySelect,
            }),
        );
    },

    listSkillsCatalog: async (companyId: string) => {
        const users = await prisma.user.findMany({
            where: { companyId },
            select: { skills: true },
        });
        const jobs = await prisma.job.findMany({
            where: { companyId },
            select: { requiredSkills: true },
        });
        const set = new Set<string>();
        users.forEach((u) => u.skills.forEach((s) => set.add(s)));
        jobs.forEach((j) => j.requiredSkills.forEach((s) => set.add(s)));
        return Array.from(set).sort();
    },

    delete: async (userId: string, companyId: string) => {
        const user = await prisma.user.findFirst({
            where: { id: userId, companyId },
        });

        if (!user) {
            throw new AppError('User not found', StatusCodes.NOT_FOUND);
        }

        const deactivated = await prisma.user.update({
            where: { id: userId },
            data: { status: 'INACTIVE' },
        });
        await authService.revokeUserAccess(userId);
        await pushService.removeAllForUser(userId, companyId);
        return deactivated;
    },
};
