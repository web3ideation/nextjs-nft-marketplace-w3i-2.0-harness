/**
 * Datei: src/app/api/marketplace/items/route.test.ts
 *
 * Zweck: Belegt die Plattform-Überlagerung der Marktplatz-Übersicht (A11a) —
 * Aufrufzahl, Abwahl, Ausfall mit Rückfall, Cache-Verhalten — und dass Suche
 * und Namenssortierung in der lokalen Pipeline bleiben. Dazu ihren Schutz
 * (A11b): Ausfall-Merker, Pause je Identität, Seitenmengen-Cache und die
 * Cache-Regel der Standardansicht über das interne Merkmal `platformFailed`.
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`, `npm run check`)
 *
 * Wichtig:
 * - **Der Test zur Aufrufzahl ist der wichtigste.** Gemessen wird die Zahl der
 *   `discoverTokens`-Aufrufe an der Aufrufstelle, **nicht** HTTP-Anfragen.
 *   Dass ein Aufruf mit bis zu 500 Identitäten eine HTTP-Anfrage bleibt, belegt
 *   `src/lib/nft-data-platform/write.test.ts`.
 * - MongoDB, der gemeinsame Cache, der Dev-Autostart und `discoverTokens` sind
 *   ersetzt. Der gemeinsame Cache ist eine **zustandsbehaftete `Map`** (ohne
 *   Ablauf), damit „zweiter Aufruf innerhalb der Pause" und „Merker gesetzt"
 *   prüfbar sind; `beforeEach` leert sie. Den Ablauf belegt
 *   `items-overlay-guard.test.ts` mit dem echten `shared-cache`. Ein Miss
 *   liefert hier `undefined`, damit `== null` im Guard mitgeprüft ist.
 * - Die Route hat keine einspeisbare Datenquelle; ihr eine zu geben wäre ein
 *   Umbau, den A11a ausdrücklich nicht macht.
 * - Suche und Namenssortierung sind mit gemocktem `aggregate` nur als
 *   **Struktur-Test** der gebauten Pipeline prüfbar, nicht als Verhalten.
 * - **Der Regressionstest des bekannten A11a-Befunds ist Pflicht:** eine Karte,
 *   die die Plattform dauerhaft mit `failed` (oder `queued`) beantwortet, darf
 *   den Antwort-Cache der Standardansicht nicht mehr verhindern und darf
 *   innerhalb der Pause keinen weiteren Discover für dieses Token auslösen.
 */

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPlatformConfigCache } from '@/lib/nft-data-platform/config';
import { PlatformResponseError, PlatformUnavailableError } from '@/lib/nft-data-platform/errors';

const aggregate = vi.fn();
const countDocuments = vi.fn();
const discoverTokens = vi.fn();
const getSharedCacheValue = vi.fn();
const setSharedCacheValue = vi.fn();

/** Zustand des gemeinsamen Caches: Wert als JSON und die gesetzte TTL. */
const sharedCache = new Map<string, { json: string; ttlSeconds: number }>();

/** Meldung, an der der Ersatz von `isRejectedByWhitelist` eine Ablehnung erkennt. */
const WHITELIST_REJECTION = 'test: von unserem Filter abgelehnt';

vi.mock('@/lib/mongodb', () => ({
    getDatabase: vi.fn(async () => ({
        collection: (name: string) => ({
            aggregate: (pipeline: unknown) => ({ toArray: async () => aggregate(name, pipeline) }),
            countDocuments: async () => countDocuments(name),
            distinct: async () => [],
        }),
    })),
}));

vi.mock('@/lib/redis/shared-cache', () => ({
    getSharedCacheValue: (...args: unknown[]) => getSharedCacheValue(...args),
    setSharedCacheValue: (...args: unknown[]) => setSharedCacheValue(...args),
}));

vi.mock('@/lib/dev-services-auto-start', () => ({}));

vi.mock('@/lib/nft-data-platform/write', () => ({
    discoverTokens: (...args: unknown[]) => discoverTokens(...args),
    isRejectedByWhitelist: (item: { message?: string }) => item.message === WHITELIST_REJECTION,
}));

const { GET } = await import('@/app/api/marketplace/items/route');

const CHAIN_ID = 11155111;
const CONTRACT = '0xabcdef0123456789abcdef0123456789abcdef01';
const DEFAULT_CACHE_KEY = 'marketplace:items:default-response:v3';
const DOWN_KEY = 'platform:items-overlay:down';
const PAGE_KEY_PREFIX = 'platform:items-overlay:page:v1:';

type DiscoverStatus = 'ready' | 'queued' | 'failed';

type Identity = { chainId: number; contractAddress: string; tokenId: string };

/** Karte in der Antwort, soweit die Tests sie lesen. */
type ResponseCard = {
    metadata: { name: string; image: string };
    contract: Record<string, unknown>;
    price: string;
};

/** `data`-Teil der Antwort, soweit die Tests ihn lesen. */
type ResponseData = {
    items: ResponseCard[];
    dataSource?: string;
    staleWarning?: boolean;
};

/** Eine Stufe der Aggregations-Pipeline. */
type PipelineStage = {
    $match?: { $or?: Array<Record<string, unknown>> };
    $sort?: Record<string, number>;
    $limit?: number;
};

/**
 * Eine Karte, wie die Pipeline sie nach `$project` liefert.
 *
 * @param tokenId - Token-ID
 * @param chainId - `marketplace.chainId` des Listings
 * @returns Karte mit lokalen Werten
 */
function pipelineItem(tokenId: string, chainId: number | string | undefined = CHAIN_ID) {
    return {
        contractAddress: CONTRACT,
        resolvedContractAddress: CONTRACT,
        tokenId: Number(tokenId),
        resolvedTokenId: tokenId,
        price: '1000',
        metadata: { name: `Lokal ${tokenId}`, image: `https://local.example.test/${tokenId}.png` },
        contract: { name: 'Lokale Sammlung', symbol: 'LOC', owner: '0xowner', tokenURI: 'ipfs://x', totalSupply: 3 },
        marketplace: { chainId },
    };
}

/**
 * Ein Token in Plattform-Form, soweit der Mapper es liest.
 *
 * @param tokenId - Token-ID
 * @returns Token in Plattform-Form
 */
function platformToken(tokenId: string) {
    return {
        chainId: CHAIN_ID,
        contractAddress: CONTRACT,
        tokenId,
        standard: 'erc721',
        name: `Plattform ${tokenId}`,
        description: null,
        externalUrl: null,
        animationOriginalUrl: null,
        attributes: [],
        media: {
            image: {
                cdnUrlOriginal: `https://cdn.example.test/${tokenId}.png`,
                cdnUrlOptimized: `https://cdn.example.test/${tokenId}.webp`,
                cdnUrlThumbnail: null,
                mimeType: 'image/png',
                width: 10,
                height: 10,
            },
            animation: null,
            audio: null,
        },
    };
}

/**
 * Discover-Antwort, die jede angefragte Identität mit dem gegebenen Zustand
 * beantwortet.
 *
 * @param status - Zustand aller Einträge
 * @returns Implementierung für die `discoverTokens`-Attrappe
 */
function answerAll(status: DiscoverStatus) {
    return answerBy(() => status);
}

/**
 * Discover-Antwort mit einem Zustand je Token.
 *
 * @param statusOf - Zustand je Token-ID
 * @param message - optional die Meldung aller Einträge (Whitelist-Ablehnung)
 * @returns Implementierung für die `discoverTokens`-Attrappe
 */
function answerBy(statusOf: (tokenId: string) => DiscoverStatus, message?: string) {
    return async (identities: Identity[]) => ({
        ok: true,
        summary: { total: identities.length, ready: 0, queued: 0, failed: 0 },
        items: identities.map((identity) => {
            const status = statusOf(identity.tokenId);
            return {
                ...identity,
                discoveryStatus: status,
                queuedJobId: null,
                jobId: null,
                token: status === 'ready' ? platformToken(identity.tokenId) : null,
                collection: status === 'ready' ? { name: 'Plattform-Sammlung', symbol: 'PLT' } : null,
                ...(message === undefined ? {} : { message }),
            };
        }),
    });
}

/**
 * Pausenschlüssel eines Tokens im gemeinsamen Cache.
 *
 * @param tokenId - Token-ID
 * @returns Schlüssel
 */
function pauseKey(tokenId: string): string {
    return `platform:discover:pause:${CHAIN_ID}:${CONTRACT}:${tokenId}`;
}

/**
 * Setzt einen Eintrag im Cache-Ersatz, als hätte ein früherer Aufruf ihn geschrieben.
 *
 * @param key - Schlüssel
 * @param value - Wert
 */
function seedCache(key: string, value: unknown): void {
    sharedCache.set(key, { json: JSON.stringify(value), ttlSeconds: 60 });
}

/** Leert Antwort-Cache und Seitenmengen-Cache, lässt Pause und Merker stehen. */
function clearResponseAndPageCache(): void {
    for (const key of [...sharedCache.keys()]) {
        if (key === DEFAULT_CACHE_KEY || key.startsWith(PAGE_KEY_PREFIX)) {
            sharedCache.delete(key);
        }
    }
}

/**
 * Liest den Antwort-Cache der Standardansicht.
 *
 * @returns gecachte Antwort oder `undefined`
 */
function cachedDefaultResponse(): ResponseData | undefined {
    const entry = sharedCache.get(DEFAULT_CACHE_KEY);
    return entry === undefined ? undefined : (JSON.parse(entry.json) as ResponseData);
}

/**
 * Token-IDs eines `discoverTokens`-Aufrufs.
 *
 * @param callIndex - Index des Aufrufs
 * @returns angefragte Token-IDs
 */
function requestedTokenIds(callIndex: number): string[] {
    return (discoverTokens.mock.calls[callIndex][0] as Identity[]).map((identity) => identity.tokenId);
}

/**
 * Lässt die Pipeline die gegebenen Karten liefern.
 *
 * @param items - Karten der Seite
 */
function pageOf(items: unknown[]) {
    aggregate.mockImplementation(async (name: string) => (name === 'marketplace_items' ? items : []));
    countDocuments.mockResolvedValue(items.length);
}

/**
 * Ruft die Route und liefert den `data`-Teil.
 *
 * @param query - Querystring ohne `?`
 * @returns `data` der Antwort
 */
async function callRoute(query = 'includeFilters=false'): Promise<ResponseData> {
    return (await callRouteWithHeaders(query)).data;
}

/**
 * Ruft die Route und liefert `data` und die Kopfzeilen.
 *
 * @param query - Querystring ohne `?`
 * @returns `data` der Antwort und ihre Kopfzeilen
 */
async function callRouteWithHeaders(
    query = 'includeFilters=false'
): Promise<{ data: ResponseData; headers: Headers }> {
    const response = await GET(new NextRequest(`http://localhost/api/marketplace/items?${query}`));
    expect(response.status).toBe(200);
    const body = await response.json();

    return { data: body.data, headers: response.headers };
}

/**
 * Zählt die Cache-Zugriffe auf den Schlüssel der Standardansicht.
 *
 * @param mock - `getSharedCacheValue`- oder `setSharedCacheValue`-Attrappe
 * @returns Zahl der Aufrufe mit dem Standardschlüssel
 */
function defaultKeyCalls(mock: ReturnType<typeof vi.fn>): number {
    return mock.mock.calls.filter((call) => call[0] === DEFAULT_CACHE_KEY).length;
}

beforeEach(() => {
    aggregate.mockReset();
    countDocuments.mockReset();
    discoverTokens.mockReset();
    getSharedCacheValue.mockReset();
    setSharedCacheValue.mockReset();

    sharedCache.clear();
    getSharedCacheValue.mockImplementation(async (key: string) => {
        // Ein Miss liefert bewusst `undefined` statt `null`: der Guard muss
        // beides als Miss lesen (`== null`).
        const entry = sharedCache.get(key);
        return entry === undefined ? undefined : JSON.parse(entry.json);
    });
    setSharedCacheValue.mockImplementation(async (key: string, value: unknown, ttlSeconds: number) => {
        sharedCache.set(key, { json: JSON.stringify(value), ttlSeconds });
    });
    discoverTokens.mockImplementation(answerAll('ready'));
    pageOf([pipelineItem('1'), pipelineItem('2')]);

    process.env.NFT_DATA_PLATFORM_ENABLED = 'true';
    process.env.NFT_API_BASE_URL = 'https://platform.example.test';
    process.env.NFT_API_READ_CLIENT_ID = 'alpha-read';
    process.env.NFT_API_READ_KEY = 'read-key';
    process.env.NFT_API_READ_SECRET = 'read-secret';
    process.env.NFT_API_OPS_CLIENT_ID = 'alpha-ops';
    process.env.NFT_API_OPS_KEY = 'ops-key';
    process.env.NFT_API_OPS_SECRET = 'ops-secret';
    // Die Konfiguration wird beim ersten Lesen gemerkt; ohne Zurücksetzen
    // hinge „Flag aus" von der Testreihenfolge ab.
    resetPlatformConfigCache();
});

afterEach(() => {
    delete process.env.NFT_DATA_PLATFORM_ENABLED;
    resetPlatformConfigCache();
});

describe('Aufrufzahl — der Kern dieses Pakets', () => {
    it.each([20, 100])('erzeugt für %i Karten genau EINEN discoverTokens-Aufruf', async (count) => {
        pageOf(Array.from({ length: count }, (_, i) => pipelineItem(String(i))));

        const body = await callRoute(`includeFilters=false&limit=${count}`);

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(discoverTokens.mock.calls[0][0]).toHaveLength(count);
        expect(body.items).toHaveLength(count);
        expect(body.dataSource).toBe('platform');
        expect(body.staleWarning).toBe(false);
    });

    it('sendet doppelte Identitäten nur einmal und überlagert trotzdem beide Karten', async () => {
        pageOf([pipelineItem('5'), pipelineItem('5'), pipelineItem('6')]);

        const body = await callRoute();

        expect(discoverTokens.mock.calls[0][0]).toEqual([
            { chainId: CHAIN_ID, contractAddress: CONTRACT, tokenId: '5' },
            { chainId: CHAIN_ID, contractAddress: CONTRACT, tokenId: '6' },
        ]);
        expect(body.items.map((item) => item.metadata.name)).toEqual([
            'Plattform 5',
            'Plattform 5',
            'Plattform 6',
        ]);
    });

    it('ruft mit 3 s Zeitgrenze und einem Versuch', async () => {
        await callRoute();

        expect(discoverTokens.mock.calls[0][2]).toEqual({ timeoutMs: 3000, maxAttempts: 1 });
    });

    it('ruft bei leerer Seite gar nicht an', async () => {
        pageOf([]);

        const body = await callRoute();

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(body.staleWarning).toBe(false);
    });
});

describe('Überlagerung — was aus der Plattform kommt und was lokal bleibt', () => {
    it('überlagert Name, Bild, Contract-Name und -Symbol, lässt owner, tokenURI, totalSupply und Preis lokal', async () => {
        const body = await callRoute();
        const item = body.items[0];

        expect(item.metadata.name).toBe('Plattform 1');
        expect(item.metadata.image).toBe('https://cdn.example.test/1.webp');
        expect(item.contract).toEqual({
            name: 'Plattform-Sammlung',
            symbol: 'PLT',
            owner: '0xowner',
            tokenURI: 'ipfs://x',
            totalSupply: 3,
        });
        expect(item.price).toBe('1000');
    });

    it('behält bei queued den lokalen Namen und setzt staleWarning', async () => {
        discoverTokens.mockImplementation(answerAll('queued'));

        const body = await callRoute();

        expect(body.items[0].metadata.name).toBe('Lokal 1');
        expect(body.dataSource).toBe('platform');
        expect(body.staleWarning).toBe(true);
    });

    it('fragt eine Karte mit abweichender chainId nicht an und zählt sie als nicht überlagert', async () => {
        pageOf([pipelineItem('1'), pipelineItem('2', 1)]);

        const body = await callRoute();

        expect(discoverTokens.mock.calls[0][0]).toEqual([
            { chainId: CHAIN_ID, contractAddress: CONTRACT, tokenId: '1' },
        ]);
        expect(body.items[1].metadata.name).toBe('Lokal 2');
        expect(body.staleWarning).toBe(true);
    });

    it('erkennt eine abweichende chainId auch als Zeichenkette', async () => {
        pageOf([pipelineItem('1'), pipelineItem('2', '1')]);

        const body = await callRoute();

        expect(discoverTokens.mock.calls[0][0]).toHaveLength(1);
        expect(body.staleWarning).toBe(true);
    });

    it('ruft nicht an und meldet local-fallback, wenn alle Karten übersprungen werden', async () => {
        pageOf([pipelineItem('1', 1)]);

        const body = await callRoute();

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(body.dataSource).toBe('local-fallback');
        expect(body.staleWarning).toBe(true);
    });

    it('fragt Adressen kleingeschrieben an', async () => {
        const item = pipelineItem('1');
        item.resolvedContractAddress = CONTRACT.toUpperCase().replace('0X', '0x');
        pageOf([item]);

        await callRoute();

        expect(discoverTokens.mock.calls[0][0][0].contractAddress).toBe(CONTRACT);
    });

    it('behandelt eine Karte ohne chainId als Karte der konfigurierten Chain', async () => {
        pageOf([pipelineItem('1', undefined)]);

        const body = await callRoute();

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(body.items[0].metadata.name).toBe('Plattform 1');
    });
});

describe('Ausfall — die Übersicht bleibt nutzbar (V32)', () => {
    it('antwortet bei Plattformausfall mit 200, lokalen Werten und staleWarning', async () => {
        discoverTokens.mockRejectedValue(new PlatformUnavailableError('weg', 503, null));

        const body = await callRoute();

        expect(body.items[0].metadata.name).toBe('Lokal 1');
        expect(body.dataSource).toBe('local-fallback');
        expect(body.staleWarning).toBe(true);
    });

    it('wirft auch bei einem Formfehler ohne Rückfallfreigabe nicht', async () => {
        discoverTokens.mockRejectedValue(new PlatformResponseError('Form weicht ab', null, null));

        const body = await callRoute();

        expect(body.items[0].metadata.name).toBe('Lokal 1');
        expect(body.staleWarning).toBe(true);
    });
});

describe('Überlagerung bewusst aus — heutiges Verhalten', () => {
    it('ruft bei Flag aus nicht an: local-fallback, ohne staleWarning', async () => {
        delete process.env.NFT_DATA_PLATFORM_ENABLED;
        resetPlatformConfigCache();

        const body = await callRoute();

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(body.items[0].metadata.name).toBe('Lokal 1');
        expect(body.dataSource).toBe('local-fallback');
        expect(body.staleWarning).toBe(false);
    });

    it('ruft bei platformOverlay=false nicht an: local-fallback, ohne staleWarning', async () => {
        const body = await callRoute('includeFilters=false&platformOverlay=false');

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(body.dataSource).toBe('local-fallback');
        expect(body.staleWarning).toBe(false);
    });
});

describe('Antwort-Cache der Standardansicht', () => {
    it('cacht die Standardansicht bei Flag aus wie bisher', async () => {
        delete process.env.NFT_DATA_PLATFORM_ENABLED;
        resetPlatformConfigCache();

        await callRoute('');

        expect(defaultKeyCalls(setSharedCacheValue)).toBe(1);
    });

    it('cacht eine erfolgreich überlagerte Standardansicht', async () => {
        await callRoute('');

        expect(defaultKeyCalls(setSharedCacheValue)).toBe(1);
    });

    // A11a-Test, unter der Regel aus A11b weiterhin richtig: ein
    // Plattformfehler. Umbenannt und um no-store und Merker erweitert.
    it.each([
        ['PlatformUnavailableError', () => new PlatformUnavailableError('weg', 503, null)],
        ['PlatformResponseError', () => new PlatformResponseError('Form weicht ab', null, null)],
    ])('cacht bei Plattformausfall nicht (%s): no-store, Merker gesetzt', async (_name, makeError) => {
        discoverTokens.mockRejectedValue(makeError());

        const { data, headers } = await callRouteWithHeaders('');

        expect(data.staleWarning).toBe(true);
        expect(defaultKeyCalls(setSharedCacheValue)).toBe(0);
        expect(headers.get('Cache-Control')).toBe('no-store');
        expect(sharedCache.has(DOWN_KEY)).toBe(true);
        expect(sharedCache.get(DOWN_KEY)?.ttlSeconds).toBe(60);
        // Kein Plattformfehler ist ein Grund zu pausieren.
        expect([...sharedCache.keys()].some((key) => key.startsWith('platform:discover:pause:'))).toBe(false);
    });

    it('setzt Cache-Control public, wenn die Überlagerung gelingt', async () => {
        const { headers } = await callRouteWithHeaders('');

        expect(headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=30');
    });

    it('gibt das interne Merkmal platformFailed nicht in der Antwort aus', async () => {
        discoverTokens.mockRejectedValue(new PlatformUnavailableError('weg', 503, null));

        const body = await callRoute('');

        expect(Object.keys(body)).not.toContain('platformFailed');
    });

    it.each([
        ['ohne lesbare Identität', () => ({ ...pipelineItem('2'), resolvedTokenId: undefined })],
        ['mit abweichender chainId', () => pipelineItem('2', 1)],
    ])('cacht die Standardansicht mit einer übersprungenen Karte (%s), staleWarning: true', async (_name, makeItem) => {
        pageOf([pipelineItem('1'), makeItem()]);

        const body = await callRoute('');

        expect(body.staleWarning).toBe(true);
        expect(defaultKeyCalls(setSharedCacheValue)).toBe(1);
        expect(cachedDefaultResponse()?.staleWarning).toBe(true);
    });

    it('ruft bei einem Treffer im Standard-Cache die Plattform nicht an', async () => {
        getSharedCacheValue.mockImplementation(async (key: string) =>
            key === DEFAULT_CACHE_KEY
                ? { items: [], pagination: {}, dataSource: 'platform', staleWarning: false }
                : null
        );

        await callRoute('');

        expect(discoverTokens).not.toHaveBeenCalled();
    });

    it('liest und schreibt bei platformOverlay=false den Standard-Cache nicht', async () => {
        await callRoute('platformOverlay=false');

        expect(defaultKeyCalls(getSharedCacheValue)).toBe(0);
        expect(defaultKeyCalls(setSharedCacheValue)).toBe(0);
    });
});

describe('Bekannter A11a-Befund — Regressionstest (Pflicht)', () => {
    it.each(['failed', 'queued'] as const)(
        'eine dauerhaft %s beantwortete Karte verhindert den Antwort-Cache nicht und wird pausiert',
        async (status) => {
            discoverTokens.mockImplementation(answerBy((tokenId) => (tokenId === '2' ? status : 'ready')));

            // Aufruf 1: genau ein Discover, Antwort mit staleWarning im Cache.
            const first = await callRoute('');

            expect(discoverTokens).toHaveBeenCalledTimes(1);
            expect(requestedTokenIds(0)).toEqual(['1', '2']);
            expect(first.staleWarning).toBe(true);
            expect(cachedDefaultResponse()?.staleWarning).toBe(true);
            expect(sharedCache.get(pauseKey('2'))?.ttlSeconds).toBe(600);
            expect(sharedCache.has(pauseKey('1'))).toBe(false);

            // Aufruf 2 innerhalb der Pause, nach Ablauf von Antwort- und
            // Seitenmengen-Cache: das Token geht nicht mehr raus.
            clearResponseAndPageCache();
            const second = await callRoute('');

            expect(discoverTokens).toHaveBeenCalledTimes(2);
            expect(requestedTokenIds(1)).toEqual(['1']);
            expect(second.staleWarning).toBe(true);
            expect(second.items[0].metadata.name).toBe('Plattform 1');
            expect(second.items[1].metadata.name).toBe('Lokal 2');
            expect(cachedDefaultResponse()?.staleWarning).toBe(true);
        }
    );
});

describe('Schutz der Überlagerung (A11b)', () => {
    it('cacht die Standardansicht, wenn alle Karten übersprungen werden — kein Plattformfehler', async () => {
        pageOf([pipelineItem('1', 1)]);

        const { data, headers } = await callRouteWithHeaders('');

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(data.staleWarning).toBe(true);
        expect(cachedDefaultResponse()?.staleWarning).toBe(true);
        expect(headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=30');
    });

    it('trägt staleWarning beim Seitenmengen-Treffer aus notOverlaid (queued beim Miss)', async () => {
        discoverTokens.mockImplementation(answerBy((tokenId) => (tokenId === '2' ? 'queued' : 'ready')));

        await callRoute();
        // Pause abgelaufen, Seitenmengen-Eintrag noch gültig.
        sharedCache.delete(pauseKey('2'));
        const hit = await callRoute();

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(hit.staleWarning).toBe(true);
    });

    it('trägt staleWarning beim Treffer, wenn die Pause einer beim Miss pausierten Karte abgelaufen ist', async () => {
        seedCache(pauseKey('2'), { pausedAt: Date.now() });

        await callRoute();
        sharedCache.delete(pauseKey('2'));
        const hit = await callRoute();

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(hit.items[1].metadata.name).toBe('Lokal 2');
        expect(hit.staleWarning).toBe(true);
    });

    it('setzt bei einem Abbildungsfehler nach erfolgreichem Aufruf keinen Merker', async () => {
        discoverTokens.mockResolvedValue({ ok: true, summary: {}, items: null });

        const { data, headers } = await callRouteWithHeaders('');

        expect(data.staleWarning).toBe(true);
        expect(sharedCache.has(DOWN_KEY)).toBe(false);
        expect(cachedDefaultResponse()?.staleWarning).toBe(true);
        expect(headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=30');
    });

    it('erzeugt für dieselbe Seitenmenge unter anderer Sortierung nur EINEN Aufruf', async () => {
        await callRoute('includeFilters=false&sortBy=price');
        pageOf([pipelineItem('2'), pipelineItem('1')]);
        const second = await callRoute('includeFilters=false&sortBy=views');

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(second.items.map((item) => item.metadata.name)).toEqual(['Plattform 2', 'Plattform 1']);
        expect(second.dataSource).toBe('platform');
        expect(second.staleWarning).toBe(false);
    });

    it('ruft bei einem Seitenmengen-Treffer nicht an, auch bei gesetztem Merker — kein Plattformfehler', async () => {
        await callRoute();
        seedCache(DOWN_KEY, { markedAt: Date.now() });

        const { data, headers } = await callRouteWithHeaders();

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(data.items[0].metadata.name).toBe('Plattform 1');
        expect(data.staleWarning).toBe(false);
        expect(headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=30');
    });

    it('ruft bei gesetztem Merker nicht an: lokal, staleWarning, no-store, kein Antwort-Cache', async () => {
        seedCache(DOWN_KEY, { markedAt: Date.now() });

        const { data, headers } = await callRouteWithHeaders('');

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(data.items[0].metadata.name).toBe('Lokal 1');
        expect(data.dataSource).toBe('local-fallback');
        expect(data.staleWarning).toBe(true);
        expect(headers.get('Cache-Control')).toBe('no-store');
        expect(defaultKeyCalls(setSharedCacheValue)).toBe(0);
    });

    it('pausiert eine Ablehnung unseres Whitelist-Filters nicht', async () => {
        discoverTokens.mockImplementation(answerBy(() => 'failed', WHITELIST_REJECTION));

        const first = await callRoute();
        clearResponseAndPageCache();
        await callRoute();

        expect(first.staleWarning).toBe(true);
        expect(sharedCache.has(pauseKey('1'))).toBe(false);
        expect(sharedCache.has(pauseKey('2'))).toBe(false);
        expect(discoverTokens).toHaveBeenCalledTimes(2);
        expect(requestedTokenIds(1)).toEqual(['1', '2']);
    });

    it('setzt für eine pausierte Identität staleWarning bei Miss UND Treffer', async () => {
        seedCache(pauseKey('2'), { pausedAt: Date.now() });

        const miss = await callRoute();
        const hit = await callRoute();

        expect(discoverTokens).toHaveBeenCalledTimes(1);
        expect(requestedTokenIds(0)).toEqual(['1']);
        expect(miss.staleWarning).toBe(true);
        expect(hit.staleWarning).toBe(true);
        expect(hit.items[0].metadata.name).toBe('Plattform 1');
    });

    it('ruft nicht an, wenn alle Identitäten pausiert sind — und cacht die Standardansicht', async () => {
        seedCache(pauseKey('1'), { pausedAt: Date.now() });
        seedCache(pauseKey('2'), { pausedAt: Date.now() });

        const { data, headers } = await callRouteWithHeaders('');

        expect(discoverTokens).not.toHaveBeenCalled();
        expect(data.staleWarning).toBe(true);
        expect(cachedDefaultResponse()?.staleWarning).toBe(true);
        expect(headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=30');
    });

    it('legt die Seitenmenge mit 30 s ab und speichert pausierte Schlüssel nicht darin', async () => {
        seedCache(pauseKey('2'), { pausedAt: Date.now() });

        await callRoute();

        const pageEntries = [...sharedCache.entries()].filter(([key]) => key.startsWith(PAGE_KEY_PREFIX));
        expect(pageEntries).toHaveLength(1);
        const [, entry] = pageEntries[0];
        expect(entry.ttlSeconds).toBe(30);
        const value = JSON.parse(entry.json) as { overlays: Record<string, unknown>; notOverlaid: string[] };
        expect(Object.keys(value.overlays)).toEqual([`${CHAIN_ID}:${CONTRACT}:1`]);
        expect(value.notOverlaid).toEqual([]);
    });
});

describe('Suche und Namenssortierung bleiben lokal (Struktur-Test)', () => {
    /**
     * Liefert die Pipeline des Kartenaufrufs an `marketplace_items`.
     *
     * @returns Stufen der Pipeline
     */
    function itemsPipeline(): PipelineStage[] {
        const call = aggregate.mock.calls.find((args) => args[0] === 'marketplace_items');
        return (call?.[1] ?? []) as PipelineStage[];
    }

    it('sucht in der Pipeline auf metadata.name', async () => {
        await callRoute('includeFilters=false&search=affe');

        const searchStage = itemsPipeline().find(
            (stage) => stage.$match?.$or?.some((condition) => 'metadata.name' in condition) === true
        );
        expect(searchStage).toBeDefined();
    });

    it('sortiert nach Namen in der Pipeline auf sortName, vor $limit', async () => {
        await callRoute('includeFilters=false&sortBy=name');

        const stages = itemsPipeline();
        const sortIndex = stages.findIndex((stage) => stage.$sort?.sortName !== undefined);
        const limitIndex = stages.findIndex((stage) => '$limit' in stage);

        expect(sortIndex).toBeGreaterThanOrEqual(0);
        expect(sortIndex).toBeLessThan(limitIndex);
    });
});
