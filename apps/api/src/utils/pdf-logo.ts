/**
 * Company logo for generated PDFs. The logo lives in company settings as a
 * small PNG/JPEG data URL (validated on save); a broken value just means no
 * logo, never a failed document.
 */
export function logoBuffer(settings: { branding?: { logoDataUrl?: string | null } } | null | undefined): Buffer | null {
    const url = settings?.branding?.logoDataUrl;
    if (!url) return null;
    const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(url);
    if (!m) return null;
    try {
        const buf = Buffer.from(m[2], 'base64');
        return buf.length > 0 ? buf : null;
    } catch {
        return null;
    }
}

/**
 * Draw the logo fitted inside maxW x maxH at (x, y). Returns the height the
 * header should reserve (0 when there is no usable logo).
 */
export function drawLogo(
    doc: { image: (src: Buffer, x: number, y: number, opts: Record<string, unknown>) => unknown },
    logo: Buffer | null,
    x: number,
    y: number,
    maxW = 150,
    maxH = 48,
): number {
    if (!logo) return 0;
    try {
        doc.image(logo, x, y, { fit: [maxW, maxH], align: 'left', valign: 'top' });
        return maxH;
    } catch {
        // Unreadable image data: carry on without it.
        return 0;
    }
}
