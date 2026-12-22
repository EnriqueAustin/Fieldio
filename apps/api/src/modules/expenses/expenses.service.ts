import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { signStoredUrl } from '../../services/photo-urls';
import { assertStoredFileUrl } from '../../services/stored-file';
import { isAssignedToJob } from '../tracking/job-location';

const withSignedReceipt = async <T extends { companyId: string; receiptUrl: string | null }>(expense: T): Promise<T> =>
    expense.receiptUrl
        ? Object.assign({}, expense, { receiptUrl: await signStoredUrl(expense.receiptUrl, expense.companyId) })
        : expense;

const createExpenseSchema = z.object({
    jobId: z.string(),
    description: z.string(),
    amount: z.number().finite().positive('Enter an amount above zero').max(10_000_000),
    date: z.string().or(z.date()),
    receiptUrl: z.string().optional(),
    category: z.enum(['MATERIALS', 'TOOLS', 'TRAVEL', 'PARTS_PURCHASE', 'OTHER']).default('OTHER'),
});

export const expensesService = {
    /** Technicians may only log costs on jobs they or their van are on. */
    assertCanLog: async (companyId: string, jobId: string, user: { userId: string; role: string }) => {
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        if (user.role === 'TECHNICIAN' && !(await isAssignedToJob(job, user.userId))) {
            throw new AppError('You can only log expenses on jobs assigned to you or your van', StatusCodes.FORBIDDEN);
        }
    },

    parse: (raw: unknown) => createExpenseSchema.parse(raw),

    create: async (companyId: string, raw: unknown, user: { userId: string; role: string }) => {
        const input = createExpenseSchema.parse(raw);
        await expensesService.assertCanLog(companyId, input.jobId, user);

        const expense = await prisma.expense.create({
            data: {
                companyId,
                jobId: input.jobId,
                userId: user.userId,
                description: input.description,
                amount: input.amount,
                receiptUrl: input.receiptUrl ? assertStoredFileUrl(input.receiptUrl, companyId) : undefined,
                category: input.category,
                date: new Date(input.date),
            },
        });
        return withSignedReceipt(expense);
    },

    getByJob: async (jobId: string, companyId: string) => {
        const expenses = await prisma.expense.findMany({
            where: { jobId, companyId },
            orderBy: { date: 'desc' }
        });
        return Promise.all(expenses.map(withSignedReceipt));
    }
};
