import { describe, expect, it } from 'vitest';
import { interpolate, renderNotificationTemplate } from '../src/modules/notifications/notification-templates';

describe('template interpolation', () => {
    it('fills flat tags', () => {
        expect(interpolate('Hi {{name}}', { name: 'Thandi' })).toBe('Hi Thandi');
    });

    it('fills dotted tags from nested objects', () => {
        const out = interpolate('{{customer.name}} owes {{invoice.total}}', {
            customer: { name: 'Thandi' },
            invoice: { total: 'R 500.00' },
        });
        expect(out).toBe('Thandi owes R 500.00');
    });

    it('fills dotted tags from flat dotted keys', () => {
        expect(interpolate('{{estimate.total}}', { 'estimate.total': 'R 9.00' })).toBe('R 9.00');
    });

    it('renders unknown tags as empty, never raw braces', () => {
        const out = interpolate('A {{missing}} B {{customer.nope}} C {{ spaced }}', { customer: {} });
        expect(out).toBe('A  B  C ');
        expect(out).not.toContain('{{');
    });

    it('keeps zero values', () => {
        expect(interpolate('{{n}}', { n: 0 })).toBe('0');
    });

    it('renders notification templates through the same interpolator', () => {
        const r = renderNotificationTemplate(
            { enabled: true, channel: 'SMS', subject: '', body: 'Hi {{customer.name}}' },
            { customer: { name: 'Lerato' } },
        );
        expect(r.body).toBe('Hi Lerato');
    });
});
