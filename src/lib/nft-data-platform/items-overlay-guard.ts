/**
 * Datei: src/lib/nft-data-platform/items-overlay-guard.ts
 *
 * Zweck: Schutz der Plattform-Überlagerung der Marktplatz-Übersicht (A11b).
 * Kapselt alles Zustandsbehaftete der Überlagerung an einer Stelle:
 * Ausfall-Merker, Drosselung je Token-Identität und den Überlagerungs-Cache
 * je Seitenmenge. Die Route entscheidet, **wann** was gilt; diese Datei sagt
 * nur, **was** gemerkt ist.
 *
 * Wird aufgerufen von:
 * - src/app/api/marketplace/items/route.ts (`overlayPageFromPlatform`)
 * - src/lib/nft-data-platform/items-overlay-guard.test.ts
 *
 * Wichtig:
 * - **Warum es das braucht.** `[Fakt]` Discover reiht auf der Plattform für
 *   `failed` und — wegen `forceMetadata` — auch für `completed` bei **jedem**
 *   Aufruf einen neuen `refresh-token`-Job ein (Plattform
 *   `packages/queue/src/index.ts`, `shouldReenqueueExistingJob`). Ohne
 *   Drosselung erzeugt jede Anfrage der Übersicht Last auf der Plattform und
 *   verbraucht das gemeinsame `alpha-read`-Budget.
 * - **Ablage ist ausschließlich `shared-cache`.** Mit `REDIS_URL` wirkt alles
 *   instanzübergreifend; **ohne Redis wirken Merker, Pause und
 *   Seitenmengen-Cache nur je Prozess** (lokaler Rückfall in `shared-cache`).
 *   Akzeptiert (Vertrag A11b). Der lokale Rückfall verdrängt ab 5000 Einträgen
 *   die am frühesten ablaufenden zuerst — bei sehr vielen Pausenschlüsseln
 *   also Merker und Seitenmengen-Einträge (Ledger).
 * - **Kein Fehlerpfad.** `shared-cache` verschluckt jeden Redis-Fehler und
 *   fällt auf den Prozessspeicher zurück; hier gibt es nichts abzufangen und
 *   deshalb kein Log für „Cache-Ausfall".
 * - **TTL in ganzen Sekunden.** `redis.set(..., 'EX', n)` scheitert an einer
 *   nicht ganzzahligen Zahl, und der Fehler würde verschluckt. Alle Dauern
 *   stehen in Millisekunden und laufen über `toTtlSeconds`.
 * - **Folge für die Anzeige:** ein pausiertes Token wird bis zu
 *   `DISCOVER_RETRY_PAUSE_MS` (zehn Minuten) nicht neu angefragt und so lange
 *   mit lokalen Werten gezeigt, auch wenn die Plattform es inzwischen kennt.
 * - **Gelesene Werte gelten als ungeprüft.** Ein Cache-Wert kommt über JSON
 *   zurück; `undefined` und `null` zählen gleichermaßen als Miss (`== null`).
 */

import { createHash } from 'node:crypto';

import { getSharedCacheValue, setSharedCacheValue } from '@/lib/redis/shared-cache';
import type { ItemOverlay } from '@/lib/nft-data-platform/mappers/marketplace-items';

/**
 * Wie lange nach einem gescheiterten Discover-Aufruf keiner rausgeht.
 *
 * 60 s: lang genug, dass eine ausgefallene Plattform nicht mit jeder Anfrage
 * der Übersicht (bis 120/min je Client) erneut getroffen wird, und kurz genug,
 * dass die Überlagerung nach einer Erholung binnen einer Minute zurückkommt.
 * Kosten: so lange läuft die Standardansicht ohne Antwort-Cache (Ledger).
 */
export const PLATFORM_DOWN_TTL_MS = 60_000;

/**
 * Pause je Token-Identität, nachdem die Plattform sie mit `queued` oder
 * `failed` beantwortet hat.
 *
 * Startwert zehn Minuten (Vertrag A11b): ein dauerhaft `failed` liefert sonst
 * je Anfrage einen neuen Job; zehn Minuten begrenzen das auf höchstens sechs
 * Discover-Aufrufe je Stunde und Token. Preis: bis zu zehn Minuten
 * Verzögerung, bis ein inzwischen indiziertes Token überlagert wird.
 * `[Annahme]` Die Indexing-Dauer liegt deutlich darunter; nicht gemessen,
 * Wert vor A10 überprüfen.
 */
export const DISCOVER_RETRY_PAUSE_MS = 600_000;

/**
 * Lebensdauer des Überlagerungs-Caches je Seitenmenge.
 *
 * 30 s: deckt den Wechsel der Sortierung über dieselben Karten ab (V34),
 * länger als der 15-s-Antwort-Cache der Standardansicht, damit dessen Ablauf
 * keinen neuen Discover auslöst.
 * `[Annahme]` 30 s Verzögerung bei Metadaten sind für die Anzeige
 * unkritisch; nicht gemessen (Ledger).
 */
export const PAGE_OVERLAY_TTL_MS = 30_000;

/** Schlüssel des Ausfall-Merkers. */
export const PLATFORM_DOWN_KEY = 'platform:items-overlay:down';

/** Präfix der Pausenschlüssel; dahinter `<chainId>:<adresse klein>:<tokenId>`. */
export const DISCOVER_PAUSE_KEY_PREFIX = 'platform:discover:pause:';

/** Präfix der Seitenmengen-Schlüssel; dahinter der Hash der Identitäten. */
export const PAGE_OVERLAY_KEY_PREFIX = 'platform:items-overlay:page:v1:';

/** Überlagerungen einer Seitenmenge in JSON-tauglicher Form. */
export type CachedPageOverlay = {
    /** Überlagerung je Identitätsschlüssel, nur für überlagerbare Karten. */
    overlays: Record<string, ItemOverlay>;
    /** Angefragte Schlüssel ohne Überlagerung. Pausierte stehen hier **nicht**. */
    notOverlaid: string[];
};

/**
 * Rechnet eine Dauer in ganze Sekunden für `setSharedCacheValue` um.
 *
 * Aufgerundet und mindestens 1, damit eine kurze Dauer nicht zu `EX 0`
 * (Redis-Fehler) wird.
 *
 * @param ms - Dauer in Millisekunden
 * @returns ganze Sekunden, mindestens 1
 */
export function toTtlSeconds(ms: number): number {
    return Math.max(1, Math.ceil(ms / 1000));
}

/**
 * Sagt, ob der Ausfall-Merker gesetzt ist.
 *
 * @returns `true`, solange der Merker nicht abgelaufen ist
 */
export async function isPlatformMarkedDown(): Promise<boolean> {
    const marker = await getSharedCacheValue<{ markedAt: number }>(PLATFORM_DOWN_KEY);
    return marker != null;
}

/**
 * Setzt den Ausfall-Merker für `PLATFORM_DOWN_TTL_MS`.
 *
 * Gesetzt bei **jedem** gescheiterten Discover-Aufruf, auch bei
 * `PlatformResponseError` (Entscheidung vom 20.11.2026, zweiter Advisor-Pass
 * Befund 4): auch eine Formabweichung wiederholt sich sonst mit jeder Anfrage.
 */
export async function markPlatformDown(): Promise<void> {
    await setSharedCacheValue(
        PLATFORM_DOWN_KEY,
        { markedAt: Date.now() },
        toTtlSeconds(PLATFORM_DOWN_TTL_MS)
    );
}

/**
 * Baut den Pausenschlüssel einer Identität.
 *
 * @param identityKey - Schlüssel aus `buildItemKey` (`chainId:adresse:tokenId`)
 * @returns Schlüssel im gemeinsamen Cache
 */
export function pauseKeyFor(identityKey: string): string {
    return `${DISCOVER_PAUSE_KEY_PREFIX}${identityKey.toLowerCase()}`;
}

/**
 * Trennt pausierte von anfragbaren Identitäten.
 *
 * Ein Lesezugriff je Schlüssel, parallel — `shared-cache` hat kein `mget`.
 * Höchstens 100 je Seite.
 *
 * @param identityKeys - deduplizierte Identitätsschlüssel der Seite
 * @returns anfragbare und pausierte Schlüssel, je in Eingabereihenfolge
 */
export async function filterPaused(
    identityKeys: readonly string[]
): Promise<{ active: string[]; paused: string[] }> {
    const markers = await Promise.all(
        identityKeys.map((key) => getSharedCacheValue<{ pausedAt: number }>(pauseKeyFor(key)))
    );
    const active: string[] = [];
    const paused: string[] = [];

    identityKeys.forEach((key, index) => {
        if (markers[index] != null) {
            paused.push(key);
        } else {
            active.push(key);
        }
    });

    return { active, paused };
}

/**
 * Pausiert Identitäten für `DISCOVER_RETRY_PAUSE_MS`.
 *
 * Welche pausiert werden, entscheidet der Aufrufer: nur, was die **Plattform**
 * mit `queued` oder `failed` beantwortet hat — keine Ablehnung unseres
 * Whitelist-Filters und kein Eintrag ohne Antwort.
 *
 * @param identityKeys - zu pausierende Identitätsschlüssel
 */
export async function markPaused(identityKeys: readonly string[]): Promise<void> {
    const ttlSeconds = toTtlSeconds(DISCOVER_RETRY_PAUSE_MS);
    const pausedAt = Date.now();

    await Promise.all(
        identityKeys.map((key) => setSharedCacheValue(pauseKeyFor(key), { pausedAt }, ttlSeconds))
    );
}

/**
 * Baut den Schlüssel einer Seitenmenge — unabhängig von Reihenfolge und
 * Dubletten der Eingabe.
 *
 * @param identityKeys - Identitätsschlüssel der Seite
 * @returns Schlüssel im gemeinsamen Cache
 */
export function pageOverlayKeyFor(identityKeys: readonly string[]): string {
    const normalized = [...new Set(identityKeys.map((key) => key.toLowerCase()))].sort();
    const hash = createHash('sha256').update(normalized.join('\n')).digest('hex');

    return `${PAGE_OVERLAY_KEY_PREFIX}${hash}`;
}

/**
 * Liest die gecachte Überlagerung einer Seitenmenge.
 *
 * @param identityKeys - Identitätsschlüssel der Seite
 * @returns gecachte Überlagerung oder `null` bei Miss
 */
export async function getPageOverlay(
    identityKeys: readonly string[]
): Promise<CachedPageOverlay | null> {
    const cached = await getSharedCacheValue<CachedPageOverlay>(pageOverlayKeyFor(identityKeys));

    if (cached == null || typeof cached !== 'object') {
        return null;
    }

    return {
        overlays: cached.overlays ?? {},
        notOverlaid: Array.isArray(cached.notOverlaid) ? cached.notOverlaid : [],
    };
}

/**
 * Speichert die Überlagerung einer Seitenmenge für `PAGE_OVERLAY_TTL_MS`.
 *
 * @param identityKeys - volle Identitätsschlüssel der Seite (vor Abzug der Pausierten)
 * @param value - Überlagerungen und nicht überlagerte Schlüssel der Plattformantwort
 */
export async function setPageOverlay(
    identityKeys: readonly string[],
    value: CachedPageOverlay
): Promise<void> {
    await setSharedCacheValue(
        pageOverlayKeyFor(identityKeys),
        value,
        toTtlSeconds(PAGE_OVERLAY_TTL_MS)
    );
}
