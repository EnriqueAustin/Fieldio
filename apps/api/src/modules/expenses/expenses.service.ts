import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { signStoredUrl } from '../../services/photo-urls';

const withSignedReceipt = async <T extends { companyId: string; receiptUrl: string | null }>(expense: T): Promise<T> =>
    expense.receiptUrl
        ? Object.assign({}, expense, { receiptUrl: await signStoredUrl(expense.receiptUrl, expense.companyId) })
        : expense;

const createExpenseSchema = z.object({
    jobId: z.string(),
    description: z.string(),
    amount: z.number(),
    date: z.string().or(z.date()),
    receiptUrl: z.string().optional(),
    category: z.enum(['MATERIALS', 'TOOLS', 'TRAVEL', 'PARTS_PURCHASE', 'OTHER']).default('OTHER'),
});

export const expensesService = {
    create: async (companyId: string, input: z.infer<typeof createExpenseSchema>, userId?: string) => {
        const job = await prisma.job.findFirst({ where: { id: input.jobId, companyId } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const expense = await prisma.expense.create({
            data: {
                companyId,
                jobId: input.jobId,
                userId: userId ?? null,
                description: input.description,
                amount: input.amount,
                receiptUrl: input.receiptUrl,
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
