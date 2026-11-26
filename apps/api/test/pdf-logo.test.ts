import { describe, expect, it, vi } from 'vitest';
import { drawLogo, logoBuffer } from '../src/utils/pdf-logo';

// 1x1 transparent PNG.
const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('company logo for PDFs', () => {
    it('decodes a stored PNG/JPEG data URL and ignores anything else', () => {
        expect(logoBuffer({ branding: { logoDataUrl: PNG } })?.length).toBeGreaterThan(0);
        expect(logoBuffer({ branding: { logoDataUrl: 'data:image/gif;base64,AAAA' } })).toBeNull();
        expect(logoBuffer({ branding: { logoDataUrl: null } })).toBeNull();
        expect(logoBuffer({})).toBeNull();
    });

    it('draws fitted and reserves header space, or reserves nothing without a logo', () => {
        const doc = { image: vi.fn() };
        expect(drawLogo(doc, logoBuffer({ branding: { logoDataUrl: PNG } }), 50, 40)).toBe(48);
        expect(doc.image).toHaveBeenCalledWith(expect.any(Buffer), 50, 40, expect.objectContaining({ fit: [150, 48] }));
        expect(drawLogo(doc, null, 50, 40)).toBe(0);
    });

    it('never fails the document on unreadable image data', () => {
        const doc = {
            image: () => {
                throw new Error('Unknown image format');
            },
        };
        expect(drawLogo(doc, Buffer.from('nope'), 50, 40)).toBe(0);
    });
});
