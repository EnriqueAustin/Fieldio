import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { userService } from './users.service';

export const userController = {
    getAll: async (req: Request, res: Response) => {
        // Pay rates are finance data: only the owner/admin and accountant see them.
        const includeCost = req.user!.role === 'ADMIN' || req.user!.role === 'ACCOUNTANT';
        const users = await userService.findAll(req.user!.companyId, includeCost);
        res.status(StatusCodes.OK).json({ status: 'success', data: { users } });
    },

    create: async (req: Request, res: Response) => {
        const { user, inviteSent } = await userService.create(req.user!.companyId, req.body);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { user, inviteSent } });
    },

    resendInvite: async (req: Request, res: Response) => {
        const { inviteSent } = await userService.resendInvite(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { inviteSent } });
    },

    update: async (req: Request, res: Response) => {
        const user = await userService.update(req.params.id, req.user!.companyId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: { user } });
    },

    updateSkills: async (req: Request, res: Response) => {
        const skills = Array.isArray(req.body?.skills) ? req.body.skills : [];
        const user = await userService.updateSkills(req.params.id, req.user!.companyId, skills);
        res.status(StatusCodes.OK).json({ status: 'success', data: { user } });
    },

    skillsCatalog: async (req: Request, res: Response) => {
        const skills = await userService.listSkillsCatalog(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { skills } });
    },

    delete: async (req: Request, res: Response) => {
        await userService.delete(req.params.id, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
};
