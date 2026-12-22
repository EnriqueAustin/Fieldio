import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { callsService } from './calls.service';
import { resolveCompanyForInboundNumber } from '../messaging/twilio-webhook';

const logCallSchema = z.object({
    direction: z.enum(['INBOUND', 'OUTBOUND']),
    fromNumber: z.string().trim().min(1).max(40),
    toNumber: z.string().trim().min(1).max(40),
    status: z.enum(['COMPLETED', 'MISSED', 'VOICEMAIL', 'FAILED', 'IN_PROGRESS', 'RINGING']).optional(),
    durationSec: z.number().int().min(0).optional(),
    notes: z.string().max(5000).optional(),
});

export const callsController = {
    list: async (req: Request, res: Response) => {
        const calls = await callsService.list(req.user!.companyId, Number(req.query.limit) || 100);
        res.status(StatusCodes.OK).json({ status: 'success', data: { calls } });
    },

    callbacks: async (req: Request, res: Response) => {
        const callbacks = await callsService.callbacks(req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { callbacks } });
    },

    callbackDone: async (req: Request, res: Response) => {
        const result = await callsService.markCallbackDone(req.user!.companyId, req.params.id, req.user!.userId);
        if (!result) {
            res.status(StatusCodes.NOT_FOUND).json({ status: 'fail', message: 'Call not found' });
            return;
        }
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    create: async (req: Request, res: Response) => {
        const result = await callsService.log({
            ...logCallSchema.parse(req.body),
            companyId: req.user!.companyId,
            userId: req.user!.userId,
        });
        res.status(StatusCodes.CREATED).json({ status: 'success', data: result });
    },

    // Twilio Voice webhook — incoming. The company comes from the dialled (To)
    // number, never from the query string.
    twilioVoice: async (req: Request, res: Response) => {
        const companyId = await resolveCompanyForInboundNumber(req.body.To);
        const from = req.body.From as string;
        const to = req.body.To as string;
        const callSid = req.body.CallSid as string;
        if (companyId && from) await callsService.notifyIncoming(companyId, from);
        if (companyId) {
            await callsService.log({
                companyId,
                direction: 'INBOUND',
                fromNumber: from,
                toNumber: to,
                status: 'RINGING',
                providerId: callSid,
            });
        }
        // Polite default TwiML — let user override on Twilio side
        res.status(StatusCodes.OK).type('text/xml').send('<Response><Say>Thank you for calling. Please hold.</Say></Response>');
    },

    twilioStatus: async (req: Request, res: Response) => {
        const companyId = await resolveCompanyForInboundNumber(req.body.To);
        const callSid = req.body.CallSid as string;
        const callStatus = req.body.CallStatus as string;
        const duration = Number(req.body.CallDuration || 0);
        const recordingUrl = req.body.RecordingUrl as string | undefined;
        if (!companyId || !callSid) {
            res.status(StatusCodes.OK).send();
            return;
        }
        const mapped =
            callStatus === 'completed' ? 'COMPLETED' :
            callStatus === 'no-answer' || callStatus === 'busy' ? 'MISSED' :
            callStatus === 'failed' ? 'FAILED' :
            'COMPLETED';
        const { prisma } = await import('@fieldio/database');
        await prisma.callLog.updateMany({
            where: { providerId: callSid, companyId },
            data: { status: mapped as any, durationSec: duration, recordingUrl, endedAt: new Date() },
        });
        res.status(StatusCodes.OK).send();
    },
};
