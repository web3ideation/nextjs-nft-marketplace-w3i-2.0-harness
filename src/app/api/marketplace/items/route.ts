/**
 * Marketplace Items API (v2)
 * 
 * Server-side NFT search, filtering, and pagination using MongoDB
 * 
 * GET /api/marketplace/items
 * 
 * Query Parameters:
 * - page: number (default: 1)
 * - limit: number (default: 20, max: 100)
 * - search: string (full-text search)
 * - contractAddress: string
 * - minPrice: string (Wei)
 * - maxPrice: string (Wei)
 * - seller: string
 * - isListed: boolean
 * - category: string
 * - tokenStandard: ERC721|ERC1155 (comma-separated)
 * - rarity: string
 * - tags: string (comma-separated)
 * - minRating: number
 * - minViews: number
 * - minLikes: number
 * - minWatchlistCount: number
 * - sortBy: price|rating|views|likes|watchlistCount|name|created
 * - sortOrder: asc|desc
 * - platformOverlay: 'false' schaltet die Plattform-Überlagerung für diesen
 *   Aufruf ab (A11a). Gesetzt von `WalletNFTsService.enrichWithMarketplaceData`,
 *   der nur Listing-Felder braucht.
 *
 * Plattform-Überlagerung (Paket A11a):
 *
 * - **Woher die Anzeigewerte kommen.** Auswahl, Filter, Suche, Sortierung,
 *   Seitenbildung, Insights, Stats und Preise laufen unverändert in MongoDB.
 *   Erst **nach** `$limit`, nur für die schon gewählte Seite, werden
 *   `metadata` (Name, Beschreibung, externe URL, Animation, Bildgruppe mit
 *   Varianten in der lokalen Schlüsselform) und
 *   `contract.name`/`contract.symbol` feldweise aus der NFT Data Platform
 *   überlagert (`mappers/marketplace-items.ts`). `owner`, `tokenURI`,
 *   `totalSupply`, `blurDataURL` und `attributes` bleiben lokal.
 * - **Aufrufzahl.** Höchstens **ein** `discoverTokens`-Aufruf je Anfrage.
 *   `[Fakt]` `POST /api/v1/tokens/discover` nimmt bis zu 500 Identitäten
 *   (Plattform, Prüfstand `cea0ea4`), die Seite hat höchstens 100 Karten;
 *   `discoverTokens` stückelt erst ab 500. Der Route-Test misst die Zahl der
 *   `discoverTokens`-Aufrufe an der Aufrufstelle, **nicht** HTTP-Anfragen —
 *   die Stückelung belegt `write.test.ts`.
 * - **Warum Suche und Namenssortierung lokal bleiben.** Sie laufen in der
 *   Pipeline vor `$limit` gegen `nft_metadata`. Sie auf die Plattform zu legen
 *   hieße, die Seitenbildung zu verlagern — das ist der offene E6-Rest, nicht
 *   A11a. Folge: eine Karte kann unter ihrem lokalen Namen gefunden oder
 *   einsortiert und mit dem Plattformnamen angezeigt werden.
 * - **Ausfall.** Ein Versuch, 3 s, dann lokale Werte mit `staleWarning: true`.
 *
 * Schutz der Überlagerung (Paket A11b, `items-overlay-guard.ts`):
 *
 * - **Reihenfolge je Anfrage.** Identitäten bilden → Seitenmengen-Cache
 *   (Treffer: kein Aufruf) → Ausfall-Merker (gesetzt: kein Aufruf) →
 *   pausierte Identitäten abziehen → höchstens ein `discoverTokens`-Aufruf →
 *   Antwort in den Seitenmengen-Cache, `queued`/`failed` der Plattform
 *   pausieren. Ein gescheiterter Aufruf setzt den Ausfall-Merker (60 s).
 * - **Cache-Regel der Standardansicht.** Sie hängt **nur** am internen
 *   Merkmal `platformFailed`, nicht an `staleWarning` oder `dataSource`
 *   (beide sind kein Fehlermerkmal). Eine einzelne nicht überlagerbare,
 *   pausierte oder übersprungene Karte wird mit `staleWarning: true`
 *   gecacht. Bei `platformFailed` gibt es keinen Antwort-Cache und
 *   `Cache-Control: no-store`. `platformFailed` geht nie in die Antwort.
 * - **Verzögerung.** Ein pausiertes Token wird bis zu zehn Minuten nicht neu
 *   angefragt und so lange mit lokalen Werten gezeigt.
 * - **Ohne Redis** wirken Merker, Pause und Seitenmengen-Cache nur je Prozess.
 * - **Nicht gelöst:** das `LENIENT`-Limit (Route + IP + User-Agent) ist
 *   umgehbar; eigener Auftrag.
 */

import { NextRequest } from 'next/server';
import { getDatabase } from '@/lib/mongodb';
import { getSharedCacheValue, setSharedCacheValue } from '@/lib/redis/shared-cache';
import { apiHandler, apiSuccess } from '@/lib/api';
import { logger } from '@/lib/logger';
import { isPlatformConfigured } from '@/lib/nft-data-platform/config';
import {
    filterPaused,
    getPageOverlay,
    isPlatformMarkedDown,
    markPaused,
    markPlatformDown,
    setPageOverlay,
    type CachedPageOverlay,
} from '@/lib/nft-data-platform/items-overlay-guard';
import {
    applyItemOverlay,
    buildItemKey,
    buildItemOverlayMap,
} from '@/lib/nft-data-platform/mappers/marketplace-items';
import { translatePlatformError } from '@/lib/nft-data-platform/view-state';
import {
    discoverTokens,
    isRejectedByWhitelist,
    type TokenIdentityInput,
} from '@/lib/nft-data-platform/write';
import { getChainConfig } from '@/services/blockchain/rpc-config';
import type { MarketplaceItemsResponse } from '@/types/marketplace/enriched-nft';
import { devLog } from '@/utils';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FILTER_OPTIONS_TTL_MS = 30_000;
const FILTER_OPTIONS_TTL_SECONDS = Math.ceil(FILTER_OPTIONS_TTL_MS / 1000);
const FILTER_OPTIONS_CACHE_KEY = 'marketplace:items:filter-options:v1';
const MARKETPLACE_DEFAULT_RESPONSE_TTL_MS = 15_000;
const MARKETPLACE_DEFAULT_RESPONSE_TTL_SECONDS = Math.ceil(MARKETPLACE_DEFAULT_RESPONSE_TTL_MS / 1000);
// v3 (A11b): ab hier kann eine gecachte Standardansicht `staleWarning: true`
// tragen. Neuer Schlüssel, damit kein Eintrag unter der alten Regel gilt.
const MARKETPLACE_DEFAULT_RESPONSE_CACHE_KEY = 'marketplace:items:default-response:v3';

interface FilterOptionsCacheEntry {
    categories: string[];
    rarities: string[];
    priceMin: string;
    priceMax: string;
    expiresAt: number;
}

let filterOptionsCache: FilterOptionsCacheEntry | null = null;

async function getMarketplaceFilterOptionsCached(db: Awaited<ReturnType<typeof getDatabase>>) {
    const now = Date.now();
    if (filterOptionsCache && filterOptionsCache.expiresAt > now) {
        return filterOptionsCache;
    }

    const sharedCachedOptions = await getSharedCacheValue<Omit<FilterOptionsCacheEntry, 'expiresAt'>>(FILTER_OPTIONS_CACHE_KEY);
    if (sharedCachedOptions) {
        filterOptionsCache = {
            ...sharedCachedOptions,
            expiresAt: now + FILTER_OPTIONS_TTL_MS,
        };
        return filterOptionsCache;
    }

    const collection = db.collection('marketplace_items');
    const insightsCollection = db.collection('admin_nft_insights');

    const [resolvedCategories, resolvedRarities, priceStats] = await Promise.all([
        insightsCollection.distinct('category'),
        insightsCollection.distinct('rarity'),
        collection.aggregate([
            { $match: { isListed: true, price: { $ne: null } } },
            {
                $group: {
                    _id: null,
                    minPrice: { $min: { $toDecimal: { $ifNull: ['$price', '0'] } } },
                    maxPrice: { $max: { $toDecimal: { $ifNull: ['$price', '0'] } } }
                }
            }
        ]).toArray()
    ]);

    filterOptionsCache = {
        categories: (resolvedCategories ?? []).filter(Boolean),
        rarities: (resolvedRarities ?? []).filter(Boolean),
        priceMin: priceStats[0]?.minPrice ? priceStats[0].minPrice.toString() : '0',
        priceMax: priceStats[0]?.maxPrice ? priceStats[0].maxPrice.toString() : '0',
        expiresAt: now + FILTER_OPTIONS_TTL_MS,
    };

    await setSharedCacheValue(FILTER_OPTIONS_CACHE_KEY, {
        categories: filterOptionsCache.categories,
        rarities: filterOptionsCache.rarities,
        priceMin: filterOptionsCache.priceMin,
        priceMax: filterOptionsCache.priceMax,
    }, FILTER_OPTIONS_TTL_SECONDS);

    return filterOptionsCache;
}

/**
 * Zeitgrenze des Überlagerungsaufrufs.
 *
 * Die Übersicht ist die meistbesuchte Ansicht. Der Client wartet sonst bis zu
 * 3 × 10 s (`config.ts`); hier wiegt eine schnelle lokale Antwort mehr als eine
 * späte überlagerte (Plan v2 A11, Abschnitt 4).
 */
const PLATFORM_OVERLAY_TIMEOUT_MS = 3_000;

/**
 * Versuche des Überlagerungsaufrufs. Einer: jede Wiederholung wäre bei
 * Discover ein neuer signierter POST mit schreibender Last auf der Plattform
 * (`client.ts`), und der lokale Rückfall ist ohnehin da.
 */
const PLATFORM_OVERLAY_MAX_ATTEMPTS = 1;

/** Ergebnis der Überlagerung einer Seite. */
type PageOverlayResult<T> = {
    items: T[];
    dataSource: 'platform' | 'local-fallback';
    staleWarning: boolean;
    /**
     * Internes Merkmal für die Cache-Regel, geht **nicht** in die Antwort.
     * `true` ausschließlich, wenn der Discover-Aufruf scheiterte oder der
     * Ausfall-Merker einen Aufruf verhinderte — nie bei einzelnen nicht
     * überlagerbaren, pausierten oder übersprungenen Karten.
     */
    platformFailed: boolean;
};

/**
 * Legt eine Seitenmengen-Überlagerung über die Karten.
 *
 * @param items - Karten der Seite
 * @param keyByIndex - Identitätsschlüssel je Karte, `null` für übersprungene
 * @param overlays - Überlagerung je Identitätsschlüssel
 * @returns neue Kartenliste
 */
function applyPageOverlays<T extends { metadata?: Record<string, unknown> | null; contract?: Record<string, unknown> | null }>(
    items: T[],
    keyByIndex: Array<string | null>,
    overlays: CachedPageOverlay['overlays']
): T[] {
    return items.map((item, index) => {
        const key = keyByIndex[index] ?? null;
        const overlay = key === null ? undefined : overlays[key];
        return overlay == null ? item : applyItemOverlay(item, overlay);
    });
}

/**
 * Überlagert die Anzeigewerte einer schon gewählten Seite aus der Plattform.
 *
 * Höchstens ein `discoverTokens`-Aufruf, und keiner bei einem Treffer im
 * Seitenmengen-Cache, bei gesetztem Ausfall-Merker oder wenn alle Identitäten
 * pausiert sind (Reihenfolge im Dateikopf). Karten ohne lesbare Identität oder
 * mit abweichender `chainId` werden nicht angefragt und zählen als nicht
 * überlagert. Eine Karte ohne `marketplace.chainId` (Altdokument) gilt als
 * Karte der konfigurierten Chain — beide Schreiber setzen Sepolia hart.
 *
 * **Fehler werden nicht geworfen**, auch nicht bei `allowLocalFallback: false`
 * (etwa `PlatformResponseError`). Anders als die Detailseite zeigt die
 * Übersicht viele Karten, und V32 nennt sie als „bleibt nutzbar" — gleiche
 * Abwägung wie A9 in `/api/collections`. Die Protokollstufe kommt trotzdem aus
 * der Übersetzung, ein Formfehler bleibt auf Stufe `error`. Jeder Fehler setzt
 * den Ausfall-Merker.
 *
 * `staleWarning` = nicht überlagert, übersprungen oder pausiert, oder
 * `platformFailed`. Pausierte werden je Anfrage bestimmt und nicht im
 * Seitenmengen-Cache gespeichert, damit Treffer und Miss dieselbe Warnung
 * tragen.
 *
 * @param items - Karten der Seite, wie die Pipeline sie liefert
 * @returns überlagerte Karten, Datenquelle, Warnflag und internes Fehlermerkmal
 */
async function overlayPageFromPlatform<
    T extends { metadata?: Record<string, unknown> | null; contract?: Record<string, unknown> | null },
>(items: T[]): Promise<PageOverlayResult<T>> {
    const chainId = getChainConfig().chain.id;
    const keyByIndex: Array<string | null> = [];
    const identityByKey = new Map<string, TokenIdentityInput>();
    let skipped = 0;

    for (const item of items) {
        const record = item as Record<string, unknown>;
        const contractAddress = record.resolvedContractAddress;
        const tokenId = record.resolvedTokenId;
        const marketplace = record.marketplace as { chainId?: unknown } | null | undefined;
        // Zahl, Zeichenkette oder BSON-Long: über Number() vergleichbar
        // machen. Fehlt der Wert (Altdokument), gilt die Karte als Karte der
        // konfigurierten Chain.
        const rawChainId = marketplace?.chainId;
        const listingChainId =
            rawChainId === null || rawChainId === undefined ? null : Number(rawChainId);

        if (
            typeof contractAddress !== 'string' ||
            contractAddress === '' ||
            typeof tokenId !== 'string' ||
            tokenId === '' ||
            (listingChainId !== null && listingChainId !== chainId)
        ) {
            keyByIndex.push(null);
            skipped += 1;
            continue;
        }

        const key = buildItemKey(chainId, contractAddress, tokenId);
        keyByIndex.push(key);

        // Mehrfach-Listings desselben Tokens gehen nur einmal raus.
        if (!identityByKey.has(key)) {
            identityByKey.set(key, { chainId, contractAddress: contractAddress.toLowerCase(), tokenId });
        }
    }

    const pageKeys = [...identityByKey.keys()];

    // Kein Aufruf. Leere Seite: nichts zu überlagern, keine Warnung. Nur
    // übersprungene Karten: nichts kam aus der Plattform, also lokal und als
    // nicht überlagert gekennzeichnet — aber kein Plattformfehler.
    if (pageKeys.length === 0) {
        return skipped > 0
            ? { items, dataSource: 'local-fallback', staleWarning: true, platformFailed: false }
            : { items, dataSource: 'platform', staleWarning: false, platformFailed: false };
    }

    // Seitenmengen-Treffer: kein Aufruf, auch nicht bei gesetztem Merker —
    // die Werte stammen aus einer erfolgreichen Antwort.
    const cachedPage = await getPageOverlay(pageKeys);

    if (cachedPage !== null) {
        const { paused } = await filterPaused(pageKeys);
        // Nicht überlagert ist jeder Schlüssel ohne Überlagerung im Eintrag —
        // nicht nur `notOverlaid`: ein beim Miss pausierter Schlüssel steht in
        // keiner der beiden Listen und bleibt lokal, auch wenn seine Pause
        // innerhalb der 30 s abläuft.
        const missing = pageKeys.some((key) => cachedPage.overlays[key] == null);

        return {
            items: applyPageOverlays(items, keyByIndex, cachedPage.overlays),
            dataSource: 'platform',
            staleWarning: missing || skipped > 0 || paused.length > 0,
            platformFailed: false,
        };
    }

    if (await isPlatformMarkedDown()) {
        logger.debug({ requested: pageKeys.length }, 'marketplace_items_platform_overlay_marked_down');
        return { items, dataSource: 'local-fallback', staleWarning: true, platformFailed: true };
    }

    const { active, paused } = await filterPaused(pageKeys);

    // Alles pausiert: kein Aufruf, lokal mit Warnung. Kein Plattformfehler,
    // die Antwort darf in den Antwort-Cache.
    if (active.length === 0) {
        return { items, dataSource: 'local-fallback', staleWarning: true, platformFailed: false };
    }

    const identities = active.map((key) => identityByKey.get(key) as TokenIdentityInput);
    let response: Awaited<ReturnType<typeof discoverTokens>>;

    // Nur der Aufruf selbst: sein Scheitern ist ein Plattformfehler.
    try {
        response = await discoverTokens(identities, undefined, {
            timeoutMs: PLATFORM_OVERLAY_TIMEOUT_MS,
            maxAttempts: PLATFORM_OVERLAY_MAX_ATTEMPTS,
        });
    } catch (error) {
        const failure = translatePlatformError(error);

        logger[failure.logLevel](
            { code: failure.code, allowLocalFallback: failure.allowLocalFallback, requested: active.length },
            'marketplace_items_platform_overlay_failed'
        );
        await markPlatformDown();

        return { items, dataSource: 'local-fallback', staleWarning: true, platformFailed: true };
    }

    let pageOverlay: CachedPageOverlay;
    let toPause: string[];

    // Abbildung der schon erhaltenen Antwort. Wirft sie (unerwartete, aber
    // schemakonforme Form), ist das ein Fehler bei uns, kein Plattformausfall:
    // kein Merker, kein `platformFailed`, lokal mit Warnung wie in A11a.
    try {
        pageOverlay = buildItemOverlayMap(active, response.items);

        // Pausiert wird nur, was die Plattform mit queued/failed beantwortet
        // hat — keine Ablehnung unseres Whitelist-Filters, kein Eintrag ohne
        // Antwort, nichts außerhalb der Anfrage.
        const activeSet = new Set(active);
        toPause = response.items
            .filter(
                (entry) =>
                    (entry.discoveryStatus === 'queued' || entry.discoveryStatus === 'failed') &&
                    !isRejectedByWhitelist(entry)
            )
            .map((entry) => buildItemKey(entry.chainId, entry.contractAddress, entry.tokenId))
            .filter((key) => activeSet.has(key));
    } catch (error) {
        logger.error(
            { error: error instanceof Error ? error.message : String(error), requested: active.length },
            'marketplace_items_platform_overlay_mapping_failed'
        );

        return { items, dataSource: 'local-fallback', staleWarning: true, platformFailed: false };
    }

    await setPageOverlay(pageKeys, pageOverlay);
    await markPaused(toPause);

    if (pageOverlay.notOverlaid.length > 0 || paused.length > 0) {
        logger.debug(
            {
                requested: active.length,
                notOverlaid: pageOverlay.notOverlaid.length,
                paused: paused.length,
                newlyPaused: toPause.length,
                skipped,
            },
            'marketplace_items_platform_overlay_partial'
        );
    }

    return {
        items: applyPageOverlays(items, keyByIndex, pageOverlay.overlays),
        dataSource: 'platform',
        staleWarning: pageOverlay.notOverlaid.length > 0 || skipped > 0 || paused.length > 0,
        platformFailed: false,
    };
}

// Auto-start sync service in dev mode
import '@/lib/dev-services-auto-start';

export const GET = apiHandler(async (request: NextRequest) => {
    const startTime = Date.now();
    const timings: Record<string, number> = {
        cacheLookupMs: 0,
        dbConnectMs: 0,
        itemsAggregationMs: 0,
        totalCountMs: 0,
        filterOptionsMs: 0,
        platformOverlayMs: 0,
    };
    const { searchParams } = new URL(request.url);

    // Parse pagination
    const page = parseInt(searchParams.get('page') || '1');
    const limit = Math.min(parseInt(searchParams.get('limit') || '20'), 100);
    const skip = (page - 1) * limit;

    // Parse filters
    const rawSearch = searchParams.get('search')?.trim();
    const search = rawSearch ? rawSearch.slice(0, 120) : null;
    const contractAddress = searchParams.get('contractAddress');
    const minPrice = searchParams.get('minPrice');
    const maxPrice = searchParams.get('maxPrice');
    const seller = searchParams.get('seller');
    const isListed = searchParams.get('isListed');
    const category = searchParams.get('category')?.split(',').filter(Boolean);
    const tokenStandard = searchParams
        .get('tokenStandard')
        ?.split(',')
        .map(value => value.trim().toUpperCase())
        .filter((value): value is 'ERC721' | 'ERC1155' => value === 'ERC721' || value === 'ERC1155');
    const rarity = searchParams.get('rarity')?.split(',').filter(Boolean);
    const tags = searchParams.get('tags')?.split(',').filter(Boolean);
    const minRating = searchParams.get('minRating');
    const minViews = searchParams.get('minViews');
    const minLikes = searchParams.get('minLikes');
    const minWatchlistCount = searchParams.get('minWatchlistCount');
    const includeFilters = searchParams.get('includeFilters') !== 'false';
    // Überlagerung bewusst abwählbar (A11a). Ein Aufrufer, der sie abwählt,
    // bekommt das heutige Verhalten — auch beim Cache, siehe unten.
    const platformOverlayRequested = searchParams.get('platformOverlay') !== 'false';

    // Parse sorting
    const sortBy = searchParams.get('sortBy') || 'price';
    const sortOrder = searchParams.get('sortOrder') || 'desc';

    // Fast-path cache for initial marketplace load (home -> marketplace)
    const isDefaultBrowseQuery =
        page === 1 &&
        limit === 20 &&
        !search &&
        !contractAddress &&
        !minPrice &&
        !maxPrice &&
        !seller &&
        (isListed === null || isListed === 'true') &&
        (!category || category.length === 0) &&
        (!tokenStandard || tokenStandard.length === 0) &&
        (!rarity || rarity.length === 0) &&
        (!tags || tags.length === 0) &&
        !minRating &&
        !minViews &&
        !minLikes &&
        !minWatchlistCount &&
        sortBy === 'price' &&
        sortOrder === 'desc' &&
        includeFilters &&
        // Sonst schriebe `?platformOverlay=false` eine nicht überlagerte
        // Antwort unter den Schlüssel der Standardansicht, und bei einem
        // Treffer bekäme derselbe Aufruf überlagerte Daten, die er abgelehnt
        // hat.
        platformOverlayRequested;

    if (isDefaultBrowseQuery) {
        const cacheLookupStart = Date.now();
        const cachedResponse = await getSharedCacheValue<MarketplaceItemsResponse['data']>(MARKETPLACE_DEFAULT_RESPONSE_CACHE_KEY);
        timings.cacheLookupMs = Date.now() - cacheLookupStart;
        if (cachedResponse) {
            const cachedApiResponse = apiSuccess({
                ...cachedResponse,
                cached: true,
                timestamp: Date.now(),
            });
            const totalDuration = Date.now() - startTime;
            const timingHeader = [
                `total=${totalDuration}`,
                `cacheLookup=${timings.cacheLookupMs}`,
            ].join(',');

            devLog.info(`⚡ Marketplace cache HIT in ${totalDuration}ms (lookup ${timings.cacheLookupMs}ms)`);
            cachedApiResponse.headers.set('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=30');
            cachedApiResponse.headers.set('X-API-Cache', 'HIT');
            cachedApiResponse.headers.set('X-API-Timing', timingHeader);
            return cachedApiResponse;
        }
    }

    // Build MongoDB query
    const query: any = {};

    // Default: only show VALID listings (isListed=true AND listingId exists)
    if (isListed === null) {
        query.isListed = true;
        query.listingId = { $ne: null, $exists: true };  // Must have valid listingId
    } else if (isListed !== null) {
        query.isListed = isListed === 'true';
        if (isListed === 'true') {
            query.listingId = { $ne: null, $exists: true };  // Must have valid listingId
        }
    }

    // Marketplace filters
    if (contractAddress) {
        const exactAddressRegex = { $regex: `^${escapeRegex(contractAddress)}$`, $options: 'i' };
        query.$or = [
            { contractAddress: exactAddressRegex },
            { nftAddress: exactAddressRegex },
            { tokenAddress: exactAddressRegex }
        ];
    }
    if (seller) query.seller = seller;
    if (tokenStandard && tokenStandard.length > 0) query.tokenStandard = { $in: tokenStandard };

    // Note: Price filters are applied later in the pipeline using $expr
    // because price is stored as string but needs numeric comparison

    // Get database and collections
    const dbConnectStart = Date.now();
    const db = await getDatabase();
    timings.dbConnectMs = Date.now() - dbConnectStart;
    const collection = db.collection('marketplace_items');

    // Build aggregation pipeline
    const pipeline: any[] = [
        { $match: query },

        // Normalize legacy address fields for downstream lookups
        {
            $addFields: {
                resolvedContractAddress: {
                    $ifNull: ['$contractAddress', { $ifNull: ['$nftAddress', '$tokenAddress'] }]
                },
                resolvedTokenId: { $toString: '$tokenId' }
            }
        },

        // Price filters using string comparison (price stored as string Wei)
        ...(minPrice ? [{
            $match: {
                $expr: {
                    $gte: [
                        { $toDecimal: { $ifNull: ['$price', '0'] } },
                        { $toDecimal: (parseFloat(minPrice) * 1e18).toString() }
                    ]
                }
            }
        }] : []),
        ...(maxPrice ? [{
            $match: {
                $expr: {
                    $lte: [
                        { $toDecimal: { $ifNull: ['$price', '0'] } },
                        { $toDecimal: (parseFloat(maxPrice) * 1e18).toString() }
                    ]
                }
            }
        }] : []),

        // JOIN with nft_metadata collection (get NFT data)
        {
            $lookup: {
                from: 'nft_metadata',
                let: {
                    contractAddr: '$resolvedContractAddress',
                    tokId: '$resolvedTokenId' // CRITICAL: Convert number to string for match
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $eq: ['$contractAddress', '$$contractAddr'] },
                                    { $eq: ['$tokenId', '$$tokId'] }
                                ]
                            }
                        }
                    }
                ],
                as: 'nftData'
            }
        },

        // DEBUG: Add debug info about nftData lookup
        {
            $addFields: {
                _debug_lookupKeys: {
                    contractAddr: '$contractAddress',
                    tokenId: '$tokenId',
                    nftDataFound: { $size: { $ifNull: ['$nftData', []] } }
                }
            }
        },

        // Unwind nft_metadata (should always have one result)
        {
            $unwind: {
                path: '$nftData',
                preserveNullAndEmptyArrays: true // Keep listings without metadata
            }
        },

        // JOIN with admin_nft_insights collection
        // Note: Insights can be collection-wide (contractAddress only) OR item-specific (contractAddress + tokenId)
        {
            $lookup: {
                from: 'admin_nft_insights',
                let: {
                    contractAddr: '$resolvedContractAddress',
                    tokId: '$resolvedTokenId'
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    // Must match contractAddress
                                    {
                                        $eq: [
                                            { $toLower: '$contractAddress' },
                                            { $toLower: '$$contractAddr' }
                                        ]
                                    },
                                    {
                                        $or: [
                                            // Case 1: Item-specific (exact tokenId match)
                                            { $eq: ['$tokenId', '$$tokId'] },
                                            // Case 2: Collection-wide (tokenId is null, empty string, or doesn't exist)
                                            {
                                                $or: [
                                                    { $eq: ['$tokenId', null] },
                                                    { $eq: ['$tokenId', ''] },
                                                    { $not: ['$tokenId'] }
                                                ]
                                            }
                                        ]
                                    }
                                ]
                            }
                        }
                    },
                    // Sort: Item-specific insights first (tokenId = $$tokId), then collection-wide
                    {
                        $addFields: {
                            isItemSpecific: { $cond: [{ $eq: ['$tokenId', '$$tokId'] }, 1, 0] }
                        }
                    },
                    {
                        $sort: {
                            isItemSpecific: -1  // Item-specific first
                        }
                    },
                    // Take only the first match
                    { $limit: 1 }
                ],
                as: 'insightsData'
            }
        },

        // Unwind insights (optional)
        {
            $unwind: {
                path: '$insightsData',
                preserveNullAndEmptyArrays: true
            }
        },

        // JOIN with nft_stats collection for sorting (rating, views, likes, watchlistCount)
        {
            $lookup: {
                from: 'nft_stats',
                let: {
                    contractAddr: '$resolvedContractAddress',
                    tokId: '$resolvedTokenId'
                },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $eq: ['$contractAddress', '$$contractAddr'] },
                                    { $eq: ['$tokenId', '$$tokId'] }
                                ]
                            }
                        }
                    }
                ],
                as: 'statsData'
            }
        },

        // Unwind stats (optional)
        {
            $unwind: {
                path: '$statsData',
                preserveNullAndEmptyArrays: true
            }
        },

        // Restructure document to match expected format (flat structure for compatibility)
        {
            $addFields: {
                // Keep original marketplace_items fields at root level
                // (for backward compatibility with NFTGallery/NFTCard)
                contractAddress: '$resolvedContractAddress',
                // CRITICAL: Convert price to STRING (MongoDB may store as BSON Long)
                price: { $toString: { $ifNull: ['$price', '0'] } },
                seller: '$seller',
                isListed: '$isListed',
                listedAt: '$listedAt',
                listingId: '$listingId',
                buyer: '$buyer',
                desiredContractAddress: { $ifNull: ['$desiredContractAddress', '$desiredTokenAddress'] },
                desiredTokenAddress: { $ifNull: ['$desiredTokenAddress', '$desiredContractAddress'] },
                desiredTokenId: '$desiredTokenId',
                currency: { $ifNull: ['$currency', '0x0000000000000000000000000000000000000000'] },

                // Add enriched data
                metadata: '$nftData.metadata',
                contract: '$nftData.contract',
                insights: '$insightsData',

                // Stats for sorting and filtering
                stats: {
                    viewCount: { $ifNull: ['$statsData.viewCount', 0] },
                    likeCount: { $ifNull: ['$statsData.likeCount', 0] },
                    watchlistCount: { $ifNull: ['$statsData.watchlistCount', 0] },
                    averageRating: { $ifNull: ['$statsData.averageRating', 0] },
                    ratingCount: { $ifNull: ['$statsData.ratingCount', 0] }
                },

                // Nested marketplace object with ALL v2 fields
                marketplace: {
                    // Core Listing
                    listingId: '$listingId',
                    isListed: '$isListed',

                    // Pricing (v1 & v2) - Convert to STRING
                    price: { $toString: { $ifNull: ['$price', '0'] } },
                    priceTotal: { $toString: { $ifNull: ['$priceTotal', '0'] } },
                    unitPrice: { $toString: { $ifNull: ['$unitPrice', '0'] } },
                    currency: { $ifNull: ['$currency', '0x0000000000000000000000000000000000000000'] },

                    // Parties
                    seller: '$seller',
                    buyer: '$buyer',

                    // Swap Data
                    desiredContractAddress: '$desiredContractAddress',
                    desiredTokenAddress: '$desiredTokenAddress',
                    desiredTokenId: '$desiredTokenId',
                    desiredErc1155Quantity: '$desiredErc1155Quantity',

                    // v2 Fields
                    tokenStandard: '$tokenStandard',
                    listingType: '$listingType',
                    status: '$status',

                    // ERC1155
                    erc1155QuantityListed: '$erc1155QuantityListed',
                    remainingQuantity: '$remainingQuantity',

                    // Advanced
                    buyerWhitelistEnabled: '$buyerWhitelistEnabled',
                    partialBuyEnabled: '$partialBuyEnabled',
                    feeRate: '$feeRate',

                    // Chain & Timestamps
                    chainId: '$chainId',
                    createdAt: '$createdAt',
                    syncedAt: '$syncedAt',
                    listedAt: '$listedAt'
                },

                // Add sort fields with null handling
                sortName: { $ifNull: ['$nftData.metadata.name', ''] },
                sortPrice: {
                    $let: {
                        vars: {
                            tokenStandard: { $ifNull: ['$tokenStandard', null] },
                            totalPriceDecimal: {
                                $convert: {
                                    input: { $ifNull: ['$price', '0'] },
                                    to: 'decimal',
                                    onError: { $toDecimal: '0' },
                                    onNull: { $toDecimal: '0' }
                                }
                            },
                            unitPriceDecimal: {
                                $convert: {
                                    input: '$unitPrice',
                                    to: 'decimal',
                                    onError: null,
                                    onNull: null
                                }
                            },
                            quantityDecimal: {
                                $convert: {
                                    input: '$erc1155QuantityListed',
                                    to: 'decimal',
                                    onError: { $toDecimal: '0' },
                                    onNull: { $toDecimal: '0' }
                                }
                            }
                        },
                        in: {
                            $cond: [
                                { $eq: ['$$tokenStandard', 'ERC1155'] },
                                {
                                    $ifNull: [
                                        '$$unitPriceDecimal',
                                        {
                                            $cond: [
                                                { $gt: ['$$quantityDecimal', { $toDecimal: '0' }] },
                                                { $divide: ['$$totalPriceDecimal', '$$quantityDecimal'] },
                                                '$$totalPriceDecimal'
                                            ]
                                        }
                                    ]
                                },
                                '$$totalPriceDecimal'
                            ]
                        }
                    }
                }, // Effective sort price: ERC1155 by unit price, others by total price
                sortCreatedAt: '$createdAt',
                sortViewCount: { $ifNull: ['$statsData.viewCount', 0] },
                sortLikeCount: { $ifNull: ['$statsData.likeCount', 0] },
                sortWatchlistCount: { $ifNull: ['$statsData.watchlistCount', 0] },
                sortAverageRating: { $ifNull: ['$statsData.averageRating', 0] }
            }
        }
    ];

    // Apply metadata filters (after $lookup)
    const metadataFilters: any = {};

    // Enhanced search across multiple fields
    if (search) {
        const searchRegex = { $regex: escapeRegex(search), $options: 'i' };
        metadataFilters.$or = [
            // NFT Metadata
            { 'metadata.name': searchRegex },
            { 'metadata.description': searchRegex },

            // Contract Info
            { 'contract.name': searchRegex },
            { 'contract.symbol': searchRegex },

            // Insights
            { 'insights.customTitle': searchRegex },
            { 'insights.title': searchRegex },
            { 'insights.category': searchRegex },
            { 'insights.rarity': searchRegex },

            // Tags and short card descriptions
            { 'insights.tags': searchRegex },
            { 'insights.cardDescriptions': searchRegex },

            // Listing identifiers
            { contractAddress: searchRegex },
            { resolvedContractAddress: searchRegex },
            { tokenId: searchRegex }
        ];
    }

    // Category filter - case-insensitive match with special character escaping
    if (category && category.length > 0) {
        devLog.info('🏷️ [API] Category filter requested:', category);
        // Escape special regex characters and create regex for each category to match case-insensitively
        const categoryRegexes = category.map(cat => {
            // Escape special regex characters (including spaces)
            const escapedCat = cat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`^${escapedCat}$`, 'i');
        });
        metadataFilters['insights.category'] = { $in: categoryRegexes };
        devLog.info('🏷️ [API] Category filter applied:', {
            input: category,
            regexes: categoryRegexes.map(r => r.source)
        });
    }

    // Rarity filter - case-insensitive match
    if (rarity && rarity.length > 0) {
        // Create regex for each rarity to match case-insensitively
        const rarityRegexes = rarity.map(r => new RegExp(`^${r}$`, 'i'));
        metadataFilters['insights.rarity'] = { $in: rarityRegexes };
    }

    // Tags filter - strict match (no fallback for missing tags)
    if (tags && tags.length > 0) {
        metadataFilters['insights.tags'] = { $in: tags };
    }

    if (Object.keys(metadataFilters).length > 0) {
        pipeline.push({ $match: metadataFilters });
    }

    // Apply stats filters
    const statsFilters: any = {};
    if (minRating) statsFilters['statsData.averageRating'] = { $gte: parseFloat(minRating) };
    if (minViews) statsFilters['statsData.viewCount'] = { $gte: parseInt(minViews) };
    if (minLikes) statsFilters['statsData.likeCount'] = { $gte: parseInt(minLikes) };
    if (minWatchlistCount) statsFilters['statsData.watchlistCount'] = { $gte: parseInt(minWatchlistCount) };

    if (Object.keys(statsFilters).length > 0) {
        pipeline.push({ $match: statsFilters });
    }

    // Build sort
    const sort: any = {};
    const sortField =
        sortBy === 'price' ? 'sortPrice' : // Use numeric sortPrice field for correct sorting
            sortBy === 'name' ? 'sortName' :
                sortBy === 'created' ? 'sortCreatedAt' :
                    sortBy === 'rating' ? 'sortAverageRating' :
                        sortBy === 'views' ? 'sortViewCount' :
                            sortBy === 'likes' ? 'sortLikeCount' :
                                sortBy === 'watchlistCount' ? 'sortWatchlistCount' :
                                    'sortPrice'; // Default to numeric price

    sort[sortField] = sortOrder === 'asc' ? 1 : -1;
    sort.listingId = 1; // Stable tie-breaker

    pipeline.push(
        { $sort: sort },
        { $skip: skip },
        { $limit: limit }
    );

    const isDebugMode = process.env.NODE_ENV === 'development';

    // Debug-only snapshot BEFORE cleaning up temporary fields
    if (isDebugMode) {
        const itemsBeforeCleanup = await collection.aggregate(pipeline).toArray();
        if (itemsBeforeCleanup.length > 0) {
            const firstItem: any = itemsBeforeCleanup[0];
            devLog.debug('\n🔍 [API Debug] BEFORE $project cleanup:');
            devLog.debug('  - contractAddress:', firstItem.contractAddress);
            devLog.debug('  - tokenId:', firstItem.tokenId);
            devLog.debug('  - Debug lookup keys:', firstItem._debug_lookupKeys);
            devLog.debug('  - nftData array length:', firstItem.nftData?.length || 0);
            if (firstItem.nftData?.[0]) {
                devLog.debug('  - nftData[0] exists with metadata?', !!firstItem.nftData[0].metadata);
            }
            devLog.debug('  - Has insightsData field?', 'insightsData' in firstItem);
            devLog.debug('  - insightsData value:', firstItem.insightsData);
            devLog.debug('  - Has insights field?', 'insights' in firstItem);
            devLog.debug('  - insights value:', firstItem.insights);
            devLog.debug('');
        }
    }

    // Clean up temporary fields but keep everything else
    pipeline.push({
        $project: {
            nftData: 0,
            insightsData: 0,
            statsData: 0,
            sortName: 0,
            sortPrice: 0, // Remove temporary numeric price field
            sortCreatedAt: 0,
            sortViewCount: 0,
            sortLikeCount: 0,
            sortWatchlistCount: 0,
            sortAverageRating: 0,
            _debug_lookupKeys: 0 // Remove debug field
        }
    });

    const itemsAggregationStart = Date.now();
    const itemsPromise = collection.aggregate(pipeline).toArray();

    const totalCountStart = Date.now();
    const totalPromise = collection.countDocuments(query);

    const [items, total] = await Promise.all([itemsPromise, totalPromise]);
    timings.itemsAggregationMs = Date.now() - itemsAggregationStart;
    timings.totalCountMs = Date.now() - totalCountStart;

    // Debug: Count items with/without insights
    const withInsights = items.filter((item: any) => item.insights).length;
    const withoutInsights = items.filter((item: any) => !item.insights).length;
    devLog.debug(`\n📊 [Marketplace API] Insights Stats:`);
    devLog.debug(`  - Total items: ${items.length}`);
    devLog.debug(`  - With insights: ${withInsights}`);
    devLog.debug(`  - Without insights: ${withoutInsights}`);
    if (withoutInsights > 0 && withoutInsights <= 3) {
        const missing = items.filter((item: any) => !item.insights).map((item: any) => ({
            address: item.contractAddress,
            tokenId: item.tokenId,
            name: item.metadata?.name
        }));
        devLog.debug(`  - Missing insights for:`, missing);
    }
    devLog.debug('');

    // Debug: Log first item structure
    if (items.length > 0) {
        const firstItem: any = items[0];
        devLog.debug('\n📋 [Marketplace API] First Item Structure:');
        devLog.debug('Root Level Fields:');
        devLog.debug('  - contractAddress:', firstItem.contractAddress);
        devLog.debug('  - tokenId:', firstItem.tokenId);
        devLog.debug('  - price:', firstItem.price);
        devLog.debug('  - seller:', firstItem.seller);
        devLog.debug('  - isListed:', firstItem.isListed);
        devLog.debug('  - listingId:', firstItem.listingId);
        devLog.debug('\nEnriched Data:');
        devLog.debug('  - metadata:', !!firstItem.metadata, firstItem.metadata ? `(name: ${firstItem.metadata.name})` : '');
        devLog.debug('  - contract:', !!firstItem.contract, firstItem.contract ? `(name: ${firstItem.contract.name})` : '');
        devLog.debug('  - insights:', !!firstItem.insights, firstItem.insights ? `(category: ${firstItem.insights.category}, rarity: ${firstItem.insights.rarity})` : '');
        // Stats removed - loaded via StatsContext
        devLog.debug('  - marketplace (nested):', !!firstItem.marketplace);
        devLog.debug('');
    }

    // Debug: Log all unique categories in result set (if category filter was used)
    if (category && category.length > 0) {
        const uniqueCategories = new Set(items.map((item: any) => item.insights?.category).filter(Boolean));
        devLog.debug('🏷️ [API] Unique categories in filtered results:', Array.from(uniqueCategories));
    }

    // Get filter options (available categories, rarities, price range) only when requested
    let categories: any[] = [];
    let rarities: any[] = [];
    let priceMin = '0';
    let priceMax = '0';

    if (includeFilters) {
        const filterOptionsStart = Date.now();
        const filterOptions = await getMarketplaceFilterOptionsCached(db);
        timings.filterOptionsMs = Date.now() - filterOptionsStart;
        categories = filterOptions.categories;
        rarities = filterOptions.rarities;
        priceMin = filterOptions.priceMin;
        priceMax = filterOptions.priceMax;

        // Debug: Log all available categories from insights
        devLog.debug('🏷️ [API] Available categories in admin_nft_insights:', categories);
    }

    // Plattform-Überlagerung (A11a): nach $limit, nur für die gelieferte
    // Seite, vor dem Schreiben in den Antwort-Cache. Bewusst aus heißt: kein
    // Versuch, `local-fallback`, aber `staleWarning: false` — die Warnung
    // bedeutet „versucht und nicht gelungen", nie „nicht versucht".
    let pageItems = items;
    let dataSource: 'platform' | 'local-fallback' = 'local-fallback';
    let staleWarning = false;
    let platformFailed = false;

    if (platformOverlayRequested && isPlatformConfigured()) {
        const overlayStart = Date.now();
        const overlay = await overlayPageFromPlatform(items);
        timings.platformOverlayMs = Date.now() - overlayStart;
        pageItems = overlay.items;
        dataSource = overlay.dataSource;
        staleWarning = overlay.staleWarning;
        platformFailed = overlay.platformFailed;
    }

    const response: MarketplaceItemsResponse['data'] = {
        items: pageItems as unknown as MarketplaceItemsResponse['data']['items'],
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            hasMore: page * limit < total
        },
        filters: {
            appliedFilters: {
                search,
                contractAddress,
                minPrice,
                maxPrice,
                seller,
                isListed,
                category,
                rarity,
                tags,
                minRating,
                minViews,
                minLikes,
                minWatchlistCount,
                sortBy,
                sortOrder
            },
            availableCategories: categories.filter(Boolean),
            availableRarities: rarities.filter(Boolean),
            priceRange: {
                min: priceMin,
                max: priceMax
            }
        },
        timestamp: Date.now(),
        cached: false,
        dataSource,
        staleWarning
    };

    // Cache-Regel (A11b): nur ein Plattformfehler verhindert den Antwort-Cache.
    // Hinge sie an `staleWarning`, verhinderte eine einzelne dauerhaft
    // `failed` beantwortete Karte jeden Cache-Eintrag, und jede Anfrage löste
    // einen Discover aus. `dataSource` ist ebenfalls kein Fehlermerkmal.
    if (isDefaultBrowseQuery && !platformFailed) {
        await setSharedCacheValue(
            MARKETPLACE_DEFAULT_RESPONSE_CACHE_KEY,
            response,
            MARKETPLACE_DEFAULT_RESPONSE_TTL_SECONDS
        );
    }

    const duration = Date.now() - startTime;
    devLog.info(
        `✅ Marketplace query completed in ${duration}ms (${total} total, ${items.length} returned) ` +
        `[db:${timings.dbConnectMs}ms agg:${timings.itemsAggregationMs}ms count:${timings.totalCountMs}ms filters:${timings.filterOptionsMs}ms cacheLookup:${timings.cacheLookupMs}ms]`
    );

    const timingHeader = [
        `total=${duration}`,
        `dbConnect=${timings.dbConnectMs}`,
        `aggregation=${timings.itemsAggregationMs}`,
        `count=${timings.totalCountMs}`,
        `filterOptions=${timings.filterOptionsMs}`,
        `cacheLookup=${timings.cacheLookupMs}`,
        `platformOverlay=${timings.platformOverlayMs}`,
    ].join(',');

    const apiResponse = apiSuccess(response);
    // Bei Plattformfehler auch kein CDN-/Browser-Cache: sonst hielte er die
    // lokalen Werte über das Ende des Ausfalls hinaus fest.
    apiResponse.headers.set(
        'Cache-Control',
        platformFailed ? 'no-store' : 'public, s-maxage=10, stale-while-revalidate=30'
    );
    apiResponse.headers.set('X-API-Cache', 'MISS');
    apiResponse.headers.set('X-API-Timing', timingHeader);
    return apiResponse;
});
