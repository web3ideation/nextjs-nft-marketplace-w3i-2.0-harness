/**
 * Datei: src/lib/nft-data-platform/mappers/marketplace-items.ts
 *
 * Zweck: Baut aus einer Discover-Antwort der NFT Data Platform die
 * Überlagerungen für die Karten von `/api/marketplace/items` und legt sie
 * **feldweise** über die lokalen Werte. Reine Abbildung, kein I/O (A11a).
 *
 * Wird aufgerufen von:
 * - src/app/api/marketplace/items/route.ts
 * - src/lib/nft-data-platform/mappers/marketplace-items.test.ts
 *
 * Wichtig:
 * - **Feldweise, nicht als Block.** `[Fakt, Advisor]` `ready` heißt nicht
 *   anzeigefertig: `mapPlatformTokenToMetadata` liefert `name: null` und
 *   `image: ''`, solange die Plattform keine Medien hat. Ein Blockersatz würde
 *   bessere lokale Werte durch ärmere ersetzen. Ein Plattformwert ersetzt den
 *   lokalen deshalb nur, wenn er brauchbar ist (nicht `null`, nicht leer).
 * - **Das Bild ist eine Einheit.** `image`, `imageOriginal`, `images` und
 *   `imageMeta` werden nur gemeinsam überlagert, und nur wenn `image` nicht
 *   leer ist. Sonst entstünde ein Mischzustand aus Plattform-`image` und
 *   lokalen Varianten, die zu einem anderen Bild gehören können.
 * - **Lokal bleiben** `blurDataURL` (die Plattform liefert keinen) und
 *   `attributes` (konservativ; `utils/nft/scrollItem.ts` liest sie). Vom
 *   Contract-Teil kommen **nur** `name` und `symbol` aus der Plattform;
 *   `owner`, `tokenURI`, `totalSupply` und alles Weitere bleiben lokal, weil
 *   die Discover-Antwort kein Guthaben trägt und `mapPlatformToContract` sie
 *   dann leer liefert.
 * - **Nur Plain-Object und Array, keine `Map`, kein `Set`.** A11b legt das
 *   Ergebnis über `JSON.stringify` in den gemeinsamen Cache; eine `Map`
 *   serialisiert zu `{}`, und ein Treffer bestünde dann still aus leeren
 *   Überlagerungen.
 * - **Bildvarianten in der lokalen Schlüsselform.** Die Plattform liefert
 *   `{ original, optimized, thumbnail }`, die Karte liest
 *   `{ thumb, small, card, detail, original }` (`NFTCard.tsx`,
 *   `utils/nft/image-variants.ts`). Ohne Abbildung fände die Karte kein
 *   `card` und fiele auf `original` zurück — jede überlagerte Karte lüde das
 *   volle Originalbild. Entschieden vom Menschen am 03.12.2026. Die
 *   Detailroute (A7a) behält die Plattformform; das ist hier bewusst anders.
 * - Gebaut mit den Mappern aus A7a (`token-detail.ts`), kein zweiter Mapper.
 */

import {
    mapPlatformTokenToMetadata,
    mapPlatformToContract,
    type DetailImageVariants,
    type DetailMetadataOverlay,
} from '@/lib/nft-data-platform/mappers/token-detail';
import type { PlatformDiscoverItem } from '@/lib/nft-data-platform/types';

/** Überlagerung einer Karte: Metadaten und die zwei Contract-Anzeigefelder. */
export type ItemOverlay = {
    metadata: DetailMetadataOverlay;
    contract: { name: string | null; symbol: string | null };
};

/** Ergebnis von `buildItemOverlayMap`. */
export type ItemOverlayMap = {
    /** Überlagerung je Schlüssel, nur für überlagerbare Karten. */
    overlays: Record<string, ItemOverlay>;
    /** Jeder angefragte Schlüssel ohne Überlagerung, in Anfragereihenfolge. */
    notOverlaid: string[];
};

/** Minimale Form einer Karte, soweit die Überlagerung sie berührt. */
export type OverlayableItem = {
    metadata?: Record<string, unknown> | null;
    contract?: Record<string, unknown> | null;
};

/**
 * Baut den Schlüssel einer Token-Identität.
 *
 * Adresse klein, Token-ID als Zeichenkette **unverändert** — die Pipeline
 * liefert sie über `$toString`, die Plattform als Zeichenkette.
 * `[offene Unsicherheit]` Ob die Plattform die Token-ID normalisiert (etwa
 * führende Nullen), ist nicht belegt.
 *
 * @param chainId - Chain-ID
 * @param contractAddress - Contract-Adresse in beliebiger Schreibweise
 * @param tokenId - Token-ID als Zeichenkette
 * @returns Schlüssel `chainId:adresse:tokenId`
 */
export function buildItemKey(chainId: number, contractAddress: string, tokenId: string): string {
    return `${chainId}:${contractAddress.toLowerCase()}:${tokenId}`;
}

/**
 * Baut die Überlagerungen für eine Seite.
 *
 * Überlagert wird nur, was `ready` ist und ein `token` trägt. Alles andere —
 * `queued`, `failed`, `ready` ohne `token`, und was in der Antwort gar nicht
 * vorkommt — landet in `notOverlaid`. Deshalb braucht die Funktion die
 * angefragten Schlüssel: „angefragt, aber nicht geantwortet" ist aus der
 * Antwort allein nicht zu bilden.
 *
 * @param requestedKeys - deduplizierte Schlüssel, die tatsächlich angefragt
 *   wurden. Seit A11b ohne die pausierten Schlüssel der Seite — die zählt die
 *   Route je Anfrage selbst als nicht überlagert.
 * @param discoverItems - Einträge der Discover-Antwort
 * @returns Überlagerungen und nicht überlagerte Schlüssel
 */
export function buildItemOverlayMap(
    requestedKeys: readonly string[],
    discoverItems: readonly PlatformDiscoverItem[]
): ItemOverlayMap {
    const answered: Record<string, ItemOverlay> = {};

    for (const item of discoverItems) {
        if (item.discoveryStatus !== 'ready' || item.token === null) {
            continue;
        }

        const contract = mapPlatformToContract({
            token: item.token,
            collection: item.collection,
            balances: {},
        });

        answered[buildItemKey(item.chainId, item.contractAddress, item.tokenId)] = {
            metadata: mapPlatformTokenToMetadata(item.token),
            contract: { name: contract.name, symbol: contract.symbol },
        };
    }

    const overlays: Record<string, ItemOverlay> = {};
    const notOverlaid: string[] = [];

    for (const key of requestedKeys) {
        const overlay = answered[key];

        if (overlay === undefined) {
            notOverlaid.push(key);
            continue;
        }

        overlays[key] = overlay;
    }

    return { overlays, notOverlaid };
}

/**
 * Prüft, ob ein Plattformwert den lokalen ersetzen darf.
 *
 * @param value - Wert aus der Plattform
 * @returns wahr, wenn nicht `null`/`undefined` und keine leere Zeichenkette
 */
function isUsable(value: unknown): boolean {
    if (value === null || value === undefined) {
        return false;
    }

    return typeof value !== 'string' || value.trim() !== '';
}

/** Bildvarianten in der Schlüsselform, die die Karten lesen. */
export type ListImageVariants = {
    thumb: string | null;
    small: string | null;
    card: string | null;
    detail: string | null;
    original: string | null;
};

/**
 * Bildet die Plattform-Varianten auf die lokale Schlüsselform ab.
 *
 * Große Stufen (`card`, `detail`) nehmen das optimierte Bild, kleine
 * (`thumb`, `small`) das Vorschaubild; fehlt eine Stufe, die nächstgrößere —
 * das Original nur als letzter Ausweg.
 *
 * @param variants - Varianten in Plattformform
 * @returns Varianten in der Form, die die Karten lesen
 */
export function toListImageVariants(variants: DetailImageVariants): ListImageVariants {
    const large = variants.optimized ?? variants.original;
    const small = variants.thumbnail ?? large;

    return {
        thumb: small,
        small,
        card: large,
        detail: large,
        original: variants.original,
    };
}

/** Metadatenfelder, die einzeln überlagert werden. */
const SINGLE_METADATA_FIELDS = ['name', 'description', 'externalUrl', 'animationUrl'] as const;

/**
 * Legt eine Überlagerung feldweise über eine Karte.
 *
 * Rein: die Eingabe bleibt unverändert, zurück kommt eine neue Karte. Felder
 * außerhalb der Liste im Dateikopf werden nicht angefasst.
 *
 * @param item - Karte aus der Pipeline
 * @param overlay - Überlagerung aus `buildItemOverlayMap`
 * @returns neue Karte mit überlagerten Anzeigewerten
 */
export function applyItemOverlay<T extends OverlayableItem>(item: T, overlay: ItemOverlay): T {
    const updates: Record<string, unknown> = {};

    for (const field of SINGLE_METADATA_FIELDS) {
        const value = overlay.metadata[field];

        if (isUsable(value)) {
            updates[field] = value;
        }
    }

    if (isUsable(overlay.metadata.image)) {
        updates.image = overlay.metadata.image;
        updates.imageOriginal = overlay.metadata.imageOriginal;
        updates.images = toListImageVariants(overlay.metadata.images);
        updates.imageMeta = overlay.metadata.imageMeta;
    }

    // Ohne brauchbaren Plattformwert bleibt `metadata` exakt, wie es war —
    // auch `null` oder fehlend. Ein leeres Objekt an seiner Stelle würde
    // Prüfungen wie `nft.metadata ? … : undefined` umdrehen.
    const metadata =
        Object.keys(updates).length > 0 ? { ...(item.metadata ?? {}), ...updates } : item.metadata;

    const usableName = isUsable(overlay.contract.name);
    const usableSymbol = isUsable(overlay.contract.symbol);
    let contract = item.contract;

    if (usableName || usableSymbol) {
        contract = { ...(item.contract ?? {}) };

        if (usableName) {
            contract.name = overlay.contract.name;
        }

        if (usableSymbol) {
            contract.symbol = overlay.contract.symbol;
        }
    }

    return { ...item, metadata, contract } as T;
}
