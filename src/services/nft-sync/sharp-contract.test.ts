/**
 * Datei: src/services/nft-sync/sharp-contract.test.ts
 *
 * Zweck: Prüft, dass die sharp-Aufrufe, die Bildroute und Worker mit fremden
 * NFT-Bildern ausführen, mit der installierten sharp-Version real funktionieren
 * (echtes Dekodieren und Kodieren, kein Mock), und dass keine verwundbare
 * sharp-Version unter 0.35.5 zurückkommt.
 *
 * Wird aufgerufen von:
 * - npm run test:run (Teil von npm run check)
 *
 * Wichtig:
 * Die Optionen hier spiegeln src/app/api/nft/image/[hash]/route.ts (compressImage)
 * und src/services/nft-sync/image-enrichment-sync.ts (buildBlurDataURL, metadata).
 * Wer dort Optionen ändert, ändert sie hier mit. Hintergrund: sharp 0.35 hat die
 * Positionsform von sharpen() entfernt, ohne Laufzeitfehler (stiller Fallback) —
 * genau solche Brüche soll dieser Test beim nächsten Bump sichtbar machen.
 */
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

/**
 * Erzeugt ein echtes PNG im Speicher.
 * @param width - Breite in Pixeln
 * @param height - Höhe in Pixeln
 * @param channels - 3 ohne, 4 mit Alphakanal
 * @returns PNG-Buffer
 */
async function makePng(width: number, height: number, channels: 3 | 4): Promise<Buffer> {
    return sharp({
        create: {
            width,
            height,
            channels,
            background: channels === 4
                ? { r: 200, g: 40, b: 90, alpha: 0.5 }
                : { r: 200, g: 40, b: 90 },
        },
    }).png().toBuffer();
}

describe('sharp-Vertrag für Bildroute und Worker', () => {
    it('läuft mindestens auf 0.35.5 (libvips/libheif/librsvg-CVEs behoben)', () => {
        const [major, minor, patch] = sharp.versions.sharp.split('.').map(Number);
        const asNumber = major * 1_000_000 + minor * 1_000 + patch;
        expect(asNumber).toBeGreaterThanOrEqual(35_005);
    });

    it('liest Metadaten eines echten Bildes (failOn: none)', async () => {
        const png = await makePng(64, 32, 4);
        const metadata = await sharp(png, { failOn: 'none' }).metadata();
        expect(metadata.width).toBe(64);
        expect(metadata.height).toBe(32);
        expect(metadata.hasAlpha).toBe(true);
    });

    it('verkleinert mit lanczos3 und schärft in Objektform wie die Bildroute', async () => {
        const png = await makePng(400, 200, 3);
        const out = await sharp(png, { failOn: 'none' })
            .resize({ width: 100, withoutEnlargement: true, fit: 'inside', kernel: sharp.kernel.lanczos3 })
            .sharpen({ sigma: 1.1, m1: 1.0, m2: 2.0 })
            .webp({ quality: 98, effort: 5, smartSubsample: false })
            .toBuffer();
        const meta = await sharp(out).metadata();
        expect(meta.format).toBe('webp');
        expect(meta.width).toBe(100);
        expect(meta.height).toBe(50);
    });

    it('kodiert AVIF und verlustfreies WebP mit den Optionen der Bildroute', async () => {
        const opaque = await makePng(48, 48, 3);
        const avif = await sharp(opaque).avif({ quality: 92, effort: 5, chromaSubsampling: '4:4:4' }).toBuffer();
        expect((await sharp(avif).metadata()).format).toBe('heif');

        const withAlpha = await makePng(48, 48, 4);
        const webp = await sharp(withAlpha).webp({ lossless: true, effort: 5 }).toBuffer();
        const webpMeta = await sharp(webp).metadata();
        expect(webpMeta.format).toBe('webp');
        expect(webpMeta.hasAlpha).toBe(true);
    });

    it('baut den 16x16-Blur-Platzhalter wie der Worker', async () => {
        const png = await makePng(300, 120, 3);
        const tiny = await sharp(png, { failOn: 'none' })
            .resize({ width: 16, height: 16, fit: 'cover' })
            .blur(0.5)
            .webp({ quality: 45, effort: 2 })
            .toBuffer();
        const meta = await sharp(tiny).metadata();
        expect(meta.width).toBe(16);
        expect(meta.height).toBe(16);
    });

    it('wirft bei Nicht-Bilddaten einen Fehler, den die Aufrufer abfangen', async () => {
        const garbage = Buffer.from('this is not an image, just text from a malicious token URI');
        await expect(sharp(garbage, { failOn: 'none' }).metadata()).rejects.toThrow();
    });
});
