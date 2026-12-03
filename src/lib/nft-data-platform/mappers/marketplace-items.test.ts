/**
 * Datei: src/lib/nft-data-platform/mappers/marketplace-items.test.ts
 *
 * Zweck: Vertragstest der Kartenüberlagerung für `/api/marketplace/items`
 * (A11a) — welche Discover-Einträge überlagern, welche nicht, und welche
 * Felder aus der Plattform kommen.
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`, `npm run check`)
 *
 * Wichtig:
 * - Der Kern ist „feldweise": ein `ready`-Token ohne Medien oder ohne Namen
 *   darf bessere lokale Werte nicht verdrängen. Die Tests nageln die
 *   **lokal gebliebenen** Felder fest, nicht nur die überlagerten.
 * - `owner`, `tokenURI`, `totalSupply` bleiben lokal. Ein Test prüft das
 *   ausdrücklich, weil `mapPlatformToContract` ohne Guthaben genau diese
 *   Felder leer liefert.
 */

import { describe, expect, it } from 'vitest';

import {
    applyItemOverlay,
    buildItemKey,
    buildItemOverlayMap,
    toListImageVariants,
} from '@/lib/nft-data-platform/mappers/marketplace-items';
import type {
    PlatformCollection,
    PlatformDiscoverItem,
    PlatformToken,
} from '@/lib/nft-data-platform/types';

const CHAIN_ID = 11155111;

/**
 * Baut ein Token in Plattform-Form.
 *
 * @param overrides - Felder, die abweichen sollen
 * @returns Token in Plattform-Form
 */
function token(overrides: Partial<PlatformToken> = {}): PlatformToken {
    return {
        _id: 'tok1',
        chainId: CHAIN_ID,
        contractAddress: '0xAbC',
        tokenId: '7',
        standard: 'erc721',
        name: 'Affe Nummer sieben',
        description: 'Ein Affe.',
        externalUrl: 'https://example.test/7',
        imageOriginalUrl: 'ipfs://bafy/7.png',
        animationOriginalUrl: null,
        audioOriginalUrl: null,
        interactiveOriginalUrl: null,
        supplyQuantity: null,
        metadataStatus: 'ready',
        mediaStatus: 'ready',
        metadataPayload: { name: 'Affe Nummer sieben' },
        attributes: [{ trait_type: 'Fell', value: 'braun' }],
        creator: null,
        media: {
            image: {
                kind: 'image',
                cdnUrlOriginal: 'https://cdn.example.test/o.png',
                cdnUrlOptimized: 'https://cdn.example.test/o.webp',
                cdnUrlThumbnail: 'https://cdn.example.test/t.webp',
                mimeType: 'image/png',
                width: 1200,
                height: 800,
                durationSec: null,
                status: 'ready',
            },
            animation: null,
            audio: null,
        },
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-02T10:00:00.000Z',
        ...overrides,
    };
}

/**
 * Baut eine Collection in Plattform-Form.
 *
 * @param overrides - Felder, die abweichen sollen
 * @returns Collection in Plattform-Form
 */
function collection(overrides: Partial<PlatformCollection> = {}): PlatformCollection {
    return {
        _id: 'col1',
        chainId: CHAIN_ID,
        contractAddress: '0xAbC',
        standard: 'erc721',
        name: 'Affensammlung',
        symbol: 'APE',
        description: null,
        externalUrl: null,
        imageOriginalUrl: null,
        bannerImageOriginalUrl: null,
        featuredImageOriginalUrl: null,
        totalSupply: '100',
        indexedTokenCount: 100,
        holderCount: 40,
        syncStatus: 'idle',
        coverImageSource: 'preview-token',
        recentTokens: [],
        preview: null,
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-02T10:00:00.000Z',
        ...overrides,
    };
}

/**
 * Baut einen Discover-Eintrag.
 *
 * @param tokenId - Token-ID
 * @param discoveryStatus - Zustand
 * @param withToken - ob ein Token mitkommt
 * @returns Discover-Eintrag
 */
function discoverItem(
    tokenId: string,
    discoveryStatus: PlatformDiscoverItem['discoveryStatus'],
    withToken = discoveryStatus === 'ready'
): PlatformDiscoverItem {
    return {
        chainId: CHAIN_ID,
        contractAddress: '0xAbC',
        tokenId,
        discoveryStatus,
        queuedJobId: null,
        jobId: null,
        token: withToken ? token({ tokenId }) : null,
        collection: withToken ? collection() : null,
    };
}

/**
 * Baut eine lokale Karte, wie sie die Pipeline liefert.
 *
 * @returns Karte mit vollständigen lokalen Werten
 */
function localItem() {
    return {
        contractAddress: '0xabc',
        tokenId: 7,
        price: '1000',
        metadata: {
            name: 'Lokaler Name',
            description: 'Lokale Beschreibung',
            image: 'https://local.example.test/7.png',
            imageOriginal: 'ipfs://local/7.png',
            images: { thumb: 'https://local.example.test/t.png', card: 'https://local.example.test/c.png' },
            imageMeta: { width: 10, height: 10, mimeType: 'image/png' },
            blurDataURL: 'data:image/png;base64,AAAA',
            externalUrl: 'https://local.example.test',
            animationUrl: null,
            attributes: [{ trait_type: 'Lokal', value: 'ja' }],
        },
        contract: {
            name: 'Lokale Sammlung',
            symbol: 'LOC',
            owner: '0xowner',
            tokenURI: 'ipfs://local/7.json',
            totalSupply: 5,
        },
    };
}

const KEY_7 = buildItemKey(CHAIN_ID, '0xAbC', '7');

describe('buildItemKey', () => {
    it('schreibt die Adresse klein und lässt die Token-ID unverändert', () => {
        expect(buildItemKey(CHAIN_ID, '0xAbC', '007')).toBe(`${CHAIN_ID}:0xabc:007`);
    });
});

describe('buildItemOverlayMap', () => {
    it('überlagert nur ready mit token', () => {
        const result = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);

        expect(Object.keys(result.overlays)).toEqual([KEY_7]);
        expect(result.notOverlaid).toEqual([]);
    });

    it('führt queued, failed, ready ohne token und nicht Geantwortetes als nicht überlagert', () => {
        const keys = ['1', '2', '3', '4'].map((id) => buildItemKey(CHAIN_ID, '0xabc', id));

        const result = buildItemOverlayMap(keys, [
            discoverItem('1', 'queued'),
            discoverItem('2', 'failed'),
            discoverItem('3', 'ready', false),
        ]);

        expect(result.overlays).toEqual({});
        expect(result.notOverlaid).toEqual(keys);
    });

    it('findet die Antwort auch, wenn die Plattform die Adresse anders schreibt', () => {
        const result = buildItemOverlayMap([buildItemKey(CHAIN_ID, '0xabc', '7')], [discoverItem('7', 'ready')]);

        expect(result.notOverlaid).toEqual([]);
    });

    it('ignoriert Antworten, die nicht angefragt waren', () => {
        const result = buildItemOverlayMap([], [discoverItem('7', 'ready')]);

        expect(result.overlays).toEqual({});
        expect(result.notOverlaid).toEqual([]);
    });

    it('liefert bei leerer Eingabe leere Ergebnisse', () => {
        expect(buildItemOverlayMap([], [])).toEqual({ overlays: {}, notOverlaid: [] });
    });

    it('ist JSON-serialisierbar ohne Verlust — A11b cacht das Ergebnis', () => {
        const result = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);

        expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    });
});

describe('toListImageVariants', () => {
    it('fällt ohne Vorschaubild auf das optimierte, ohne optimiertes auf das Original zurück', () => {
        expect(
            toListImageVariants({ original: 'o', optimized: null, thumbnail: null })
        ).toEqual({ thumb: 'o', small: 'o', card: 'o', detail: 'o', original: 'o' });
        expect(
            toListImageVariants({ original: 'o', optimized: 'p', thumbnail: null })
        ).toEqual({ thumb: 'p', small: 'p', card: 'p', detail: 'p', original: 'o' });
    });
});

describe('applyItemOverlay — was aus der Plattform kommt', () => {
    it('überlagert Name, Beschreibung, externe URL und die Bildgruppe', () => {
        const { overlays } = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);

        const result = applyItemOverlay(localItem(), overlays[KEY_7]);

        expect(result.metadata.name).toBe('Affe Nummer sieben');
        expect(result.metadata.description).toBe('Ein Affe.');
        expect(result.metadata.externalUrl).toBe('https://example.test/7');
        expect(result.metadata.image).toBe('https://cdn.example.test/o.webp');
        expect(result.metadata.imageOriginal).toBe('https://cdn.example.test/o.png');
        expect(result.metadata.images).toEqual({
            thumb: 'https://cdn.example.test/t.webp',
            small: 'https://cdn.example.test/t.webp',
            card: 'https://cdn.example.test/o.webp',
            detail: 'https://cdn.example.test/o.webp',
            original: 'https://cdn.example.test/o.png',
        });
        expect(result.metadata.imageMeta).toEqual({ width: 1200, height: 800, mimeType: 'image/png' });
    });

    it('überlagert vom Contract nur Name und Symbol', () => {
        const { overlays } = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);

        const result = applyItemOverlay(localItem(), overlays[KEY_7]);

        expect(result.contract).toEqual({
            name: 'Affensammlung',
            symbol: 'APE',
            owner: '0xowner',
            tokenURI: 'ipfs://local/7.json',
            totalSupply: 5,
        });
    });

    it('verändert die Eingabe nicht', () => {
        const { overlays } = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);
        const item = localItem();
        const before = JSON.parse(JSON.stringify(item));

        applyItemOverlay(item, overlays[KEY_7]);

        expect(item).toEqual(before);
    });
});

describe('applyItemOverlay — was lokal bleibt', () => {
    it('lässt blurDataURL, attributes und Felder außerhalb von metadata/contract stehen', () => {
        const { overlays } = buildItemOverlayMap([KEY_7], [discoverItem('7', 'ready')]);

        const result = applyItemOverlay(localItem(), overlays[KEY_7]);

        expect(result.metadata.blurDataURL).toBe('data:image/png;base64,AAAA');
        expect(result.metadata.attributes).toEqual([{ trait_type: 'Lokal', value: 'ja' }]);
        expect(result.price).toBe('1000');
        expect(result.tokenId).toBe(7);
    });

    it('lässt bei name: null den lokalen Namen stehen', () => {
        const item = discoverItem('7', 'ready');
        item.token = token({ name: null });
        const { overlays } = buildItemOverlayMap([KEY_7], [item]);

        const result = applyItemOverlay(localItem(), overlays[KEY_7]);

        expect(result.metadata.name).toBe('Lokaler Name');
    });

    it('lässt bei leerem Bild die ganze Bildgruppe lokal — kein Mischzustand', () => {
        const item = discoverItem('7', 'ready');
        item.token = token({ media: { image: null, animation: null, audio: null } });
        const { overlays } = buildItemOverlayMap([KEY_7], [item]);
        const local = localItem();

        const result = applyItemOverlay(local, overlays[KEY_7]);

        expect(result.metadata.image).toBe(local.metadata.image);
        expect(result.metadata.imageOriginal).toBe(local.metadata.imageOriginal);
        expect(result.metadata.images).toEqual(local.metadata.images);
        expect(result.metadata.imageMeta).toEqual(local.metadata.imageMeta);
        // Der Name kommt trotzdem aus der Plattform: feldweise, nicht als Block.
        expect(result.metadata.name).toBe('Affe Nummer sieben');
    });

    it('lässt eine leere Beschreibung und fehlende Collection lokal', () => {
        const item = discoverItem('7', 'ready');
        item.token = token({ description: null });
        item.collection = null;
        const { overlays } = buildItemOverlayMap([KEY_7], [item]);

        const result = applyItemOverlay(localItem(), overlays[KEY_7]);

        expect(result.metadata.description).toBe('Lokale Beschreibung');
        expect(result.contract.name).toBe('Lokale Sammlung');
        expect(result.contract.symbol).toBe('LOC');
    });

    it('lässt fehlende lokale metadata unverändert, wenn die Plattform nichts Brauchbares liefert', () => {
        const item = discoverItem('7', 'ready');
        item.token = token({
            name: null,
            description: null,
            externalUrl: null,
            media: { image: null, animation: null, audio: null },
        });
        item.collection = collection({ name: null, symbol: null });
        const { overlays } = buildItemOverlayMap([KEY_7], [item]);

        const result = applyItemOverlay({ metadata: undefined, contract: null }, overlays[KEY_7]);

        expect(result.metadata).toBeUndefined();
        expect(result.contract).toBeNull();
    });
});
