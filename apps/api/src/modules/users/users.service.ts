import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { assertOwned } from '../../utils/ownership';
import { z } from 'zod';
import { pushService } from '../push/push.service';
import { authService } from '../auth/auth.service';
import { invalidateSessionUser } from '../../middleware/auth';
import { socketService } from '../../services/socket.service';

const createUserSchema = z.object({
    email: z.string().email(),
    // Leave out to invite by email: the person sets their own password.
    password: z.string().min(8).optional(),
    role: z.enum(['ADMIN', 'DISPATCHER', 'OFFICE', 'TECHNICIAN', 'CSR', 'SALES', 'ACCOUNTANT']),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    branchId: z.string().uuid().optional().nullable(),
    skills: z.array(z.string()).optional(),
});

const updateUserSchema = z.object({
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
    firstName: true,
    lastName: true,
    role: true,
    status: true,
    branchId: true,
    skills: true,
    permissions: true,
};

export const userService = {
    findAll: async (companyId: string, includeCost = false) => {
        const users = await prisma.user.findMany({
            where: { companyId },
            select: { ...userListSelect, hourlyCost: includeCost },
        });
        return users.map((u) => ({
            ...u,
            ...(includeCost ? { hourlyCost: u.hourlyCost == null ? null : Number(u.hourlyCost) } : {}),
        }));
    },

    create: async (companyId: string, raw: unknown) => {
        const input = createUserSchema.parse(raw);
        const existingUser = await prisma.user.findUnique({
            where: { email: input.email },
        });

        if (existingUser) {
            throw new AppError('Email already in use', StatusCodes.CONFLICT);
        }

        await assertOwned(companyId, { branchId: input.branchId });

        const invite = !input.password;
        // An invited user gets an unguessable placeholder hash until they accept.
        const hashedPassword = await bcrypt.hash(input.password ?? crypto.randomBytes(32).toString('hex'), 12);

        const user = await prisma.user.create({
            data: {
                email: input.email,
                passwordHash: hashedPassword,
                firstName: input.firstName,
                lastName: input.lastName,
                role: input.role,
                companyId,
                branchId: input.branchId ?? null,
                skills: input.skills ?? [],
                status: invite ? 'INVITED' : 'ACTIVE',
            },
            select: userSummarySelect,
        });

        if (!invite) return { user, inviteSent: false };
        const { sent } = await authService.sendInvite(user.id);
        return { user, inviteSent: sent };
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

        await assertOwned(companyId, { branchId: input.branchId });

        const { canIssueCoC, ...rest } = input;
        const data: Record<string, unknown> = { ...rest };
        // Merge the CoC capability into the existing permissions JSON so other
        // capabilities aren't clobbered.
        if (canIssueCoC !== undefined) {
            const current = (user.permissions as Record<string, unknown> | null) ?? {};
            data.permissions = { ...current, canIssueCoC };
        }

        const updated = await prisma.user.update({
            where: { id: userId },
            data,
            select: userSummarySelect,
        });
        if (data.status === 'INACTIVE') {
            await authService.revokeUserAccess(userId);
            // A deactivated user's phones must stop getting job alerts.
            await pushService.removeAllForUser(userId, companyId);
        }
        invalidateSessionUser(userId);
        // Socket rooms are keyed by role, so a role change needs a fresh handshake.
        if (input.role !== undefined && input.role !== user.role) socketService.disconnectUser(userId);
        return updated;
    },

    updateSkills: async (userId: string, companyId: string, skills: string[]) => {
        const user = await prisma.user.findFirst({ where: { id: userId, companyId } });
        if (!user) throw new AppError('User not found', StatusCodes.NOT_FOUND);
        const clean = Array.from(new Set(skills.map((s) => s.trim()).filter(Boolean)));
        return prisma.user.update({
            where: { id: userId },
            data: { skills: clean },
            select: userSummarySelect,
        });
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
