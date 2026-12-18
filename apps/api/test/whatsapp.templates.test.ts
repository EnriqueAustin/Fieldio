import crypto from 'crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    db: {
        notificationLog: {
            create: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn(),
            findFirst: vi.fn(),
        },
        // No customer has opted out.
        customer: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    },
    sms: vi.fn(),
}));
vi.mock('@fieldio/database', () => ({ prisma: h.db }));
vi.mock('../src/services/notifications/sms.service', () => ({
    smsService: { sendText: h.sms },
    buildEnRouteText: (tech: string) => `Your technician ${tech} is on the way.`,
}));
vi.mock('../src/config/env', () => ({
    config: {
        WHATSAPP_API_TOKEN: 'tok',
        WHATSAPP_PHONE_NUMBER_ID: '123',
        WHATSAPP_API_VERSION: 'v23.0',
        WHATSAPP_TEMPLATE_LANG: 'en',
        WHATSAPP_APP_SECRET: 'shh',
        WHATSAPP_VERIFY_TOKEN: 'verify-me',
    },
}));

import { templateParam, whatsappService } from '../src/services/notifications/whatsapp.service';
import { whatsappWebhookReceive, whatsappWebhookVerify } from '../src/modules/messaging/whatsapp-webhook';

const fetchMock = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    h.db.notificationLog.create.mockResolvedValue({ id: 'log1' });
    h.db.notificationLog.update.mockResolvedValue({});
    h.sms.mockResolvedValue({ ok: true, sid: 'SM1' });
});
afterEach(() => vi.unstubAllGlobals());

const ok = (id = 'wamid.1') => ({ ok: true, json: async () => ({ messages: [{ id }] }) });

describe('template sends', () => {
    it('sends an approved template with cleaned-up body parameters', async () => {
        fetchMock.mockResolvedValue(ok());
        const r = await whatsappService.sendInvoice('+27 82 123 4567', {
            invoiceNumber: 'INV-7',
            total: 'R 1 200.00',
            payUrl: 'https://pay/x',
            companyName: 'Mthembu\nPlumbing',
            companyId: 'c1',
        });
        expect(r).toMatchObject({ ok: true, channel: 'WHATSAPP', id: 'wamid.1' });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('https://graph.facebook.com/v23.0/123/messages');
        const sent = JSON.parse(init.body);
        expect(sent).toMatchObject({
            messaging_product: 'whatsapp',
            to: '+27821234567',
            type: 'template',
            template: { name: 'fieldio_invoice', language: { code: 'en' } },
        });
        expect(sent.template.components[0].parameters.map((p: any) => p.text)).toEqual([
            'INV-7', 'R 1 200.00', 'Mthembu Plumbing', 'https://pay/x',
        ]);
        // The SMS text rides along on the log for a later failed-delivery report.
        expect(h.db.notificationLog.create.mock.calls[0][0].data.payload.smsFallback).toContain('INV-7');
        expect(h.sms).not.toHaveBeenCalled();
    });

    it('falls back to SMS when Meta refuses the template', async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'Template name does not exist' } }) });
        const r = await whatsappService.sendUpdate('+27821234567', {
            companyName: 'Mthembu Plumbing',
            body: 'Your certificate is ready',
            companyId: 'c1',
            template: 'certificate_sent',
        });
        expect(r).toMatchObject({ ok: true, channel: 'SMS', fellBack: true });
        expect(h.sms).toHaveBeenCalledWith('+27821234567', 'Your certificate is ready', 'c1', 'certificate_sent');
    });

    it('keeps inbox replies as free-form text with no SMS fallback', async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'outside window' } }) });
        const r = await whatsappService.sendText('+27821234567', 'Sure, see you at 2', 'c1');
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ type: 'text', text: { body: 'Sure, see you at 2' } });
        expect(r.ok).toBe(false);
        expect(h.sms).not.toHaveBeenCalled();
    });

    it('never sends an empty or multi-line parameter', () => {
        expect(templateParam('  ')).toBe('-');
        expect(templateParam('a\n\nb\tc     d')).toBe('a b c d');
    });
});

describe('status webhook', () => {
    const app = express();
    app.get('/webhooks/whatsapp', whatsappWebhookVerify);
    app.post('/webhooks/whatsapp', express.raw({ type: 'application/json' }), whatsappWebhookReceive);

    const payload = (status: string) =>
        JSON.stringify({
            entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status, errors: [{ code: 131026, title: 'Message undeliverable' }] }] } }] }],
        });
    const sign = (body: string) => 'sha256=' + crypto.createHmac('sha256', 'shh').update(body).digest('hex');
    const settle = () => new Promise((r) => setTimeout(r, 20));

    it('answers the subscription handshake only with the right token', async () => {
        const good = await request(app).get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' });
        expect(good.status).toBe(200);
        expect(good.text).toBe('42');
        const bad = await request(app).get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' });
        expect(bad.status).toBe(403);
    });

    it('rejects an unsigned report', async () => {
        const body = payload('failed');
        const res = await request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').send(body);
        expect(res.status).toBe(401);
        expect(h.db.notificationLog.findFirst).not.toHaveBeenCalled();
    });

    it('re-sends a failed template once by SMS', async () => {
        h.db.notificationLog.findFirst.mockResolvedValue({
            id: 'log1', status: 'SENT', toAddress: '+27821234567', companyId: 'c1', template: 'invoice_sent',
            payload: { smsFallback: 'Invoice INV-7 is ready' },
        });
        h.db.notificationLog.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
        const body = payload('failed');
        for (let i = 0; i < 2; i++) {
            const res = await request(app)
                .post('/webhooks/whatsapp')
                .set('Content-Type', 'application/json')
                .set('X-Hub-Signature-256', sign(body))
                .send(body);
            expect(res.status).toBe(200);
            await settle();
        }
        expect(h.sms).toHaveBeenCalledTimes(1);
        expect(h.sms).toHaveBeenCalledWith('+27821234567', 'Invoice INV-7 is ready', 'c1', 'invoice_sent_sms_fallback');
        expect(h.db.notificationLog.updateMany.mock.calls[0][0].data.error).toContain('131026');
    });

    it('marks delivered without sending anything', async () => {
        h.db.notificationLog.findFirst.mockResolvedValue({ id: 'log1', status: 'SENT', payload: { smsFallback: 'x' } });
        const body = payload('delivered');
        await request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(body)).send(body);
        await settle();
        expect(h.db.notificationLog.update).toHaveBeenCalledWith({ where: { id: 'log1' }, data: { status: 'DELIVERED' } });
        expect(h.sms).not.toHaveBeenCalled();
    });
});
