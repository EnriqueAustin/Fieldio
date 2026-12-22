import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { dunningService } from './dunning.service';
import { mergeCompanySettings } from '../company/company-settings';

const ruleSchema = z.object({
    name: z.string().trim().max(120).optional(),
    daysAfterDue: z.coerce.number().int().min(1).max(365),
    channel: z.enum(['EMAIL', 'SMS', 'WHATSAPP']),
    subject: z.string().trim().max(200).nullish(),
    body: z.string().trim().min(5).max(1600),
    active: z.boolean().optional(),
});

export const dunningController = {
    status: async (req: Request, res: Response) => {
        const status = await dunningService.status(req.user!.companyId);
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { ...status, canToggle: req.user!.role === 'ADMIN' },
        });
    },
    setEnabled: async (req: Request, res: Response) => {
        const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
        const companyId = req.user!.companyId;
        const current = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
        await prisma.company.update({
            where: { id: companyId },
            data: { settings: mergeCompanySettings(current?.settings, { modules: { dunning: enabled } } as any) as any },
        });
        if (enabled) await dunningService.seedDefaults(companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: await dunningService.status(companyId) });
    },
    listRules: async (req: Request, res: Response) => {
        const rules = await dunningService.listRules(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { rules } });
    },
    createRule: async (req: Request, res: Response) => {
        const data = ruleSchema.parse(req.body);
        const rule = await dunningService.createRule(req.user!.companyId, {
            ...data,
            name: data.name || `${data.daysAfterDue}-day ${data.channel}`,
        });
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { rule } });
    },
    updateRule: async (req: Request, res: Response) => {
        const data = ruleSchema.partial().parse(req.body);
        await dunningService.updateRule(req.params.id, req.user!.companyId, data);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
    deleteRule: async (req: Request, res: Response) => {
        await dunningService.deleteRule(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
    seedDefaults: async (req: Request, res: Response) => {
        await dunningService.seedDefaults(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
    runNow: async (req: Request, res: Response) => {
        const result = await dunningService.runSweep(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },
};
