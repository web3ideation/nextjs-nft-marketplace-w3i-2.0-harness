/**
 * Datei: src/lib/db/platform-registrations.ts
 *
 * Zweck: Speicher für den Registrierungszustand der Collections an der NFT Data
 * Platform (V63). Ein Dokument je `{chainId, contractAddress}` in der
 * Collection `platform_collection_registrations`.
 *
 * Wird aufgerufen von:
 * - src/services/nft-sync/platform-registration-sync.ts (Abgleich, A4c-1)
 * - src/lib/db/platform-registrations.test.ts
 * - src/app/api/admin/platform-registrations/route.ts (Liste, „als gemeldet
 *   markieren", „erneut versuchen", A4c-2)
 *
 * Wichtig:
 * - **Schema und Zustände stehen in `docs/adr/0003-plattform-registrierungszustand.md`.**
 *   Wer hier einen Zustand ergänzt, ergänzt ihn dort mit.
 * - **Die Übernahme ist das Herzstück.** `claim` setzt in einem einzigen
 *   `findOneAndUpdate` eine Lease. Nur wer sie bekommt, darf die Plattform
 *   rufen. Damit rufen Worker-Takt und Admin-Knopf (A4c-2) die Plattform für
 *   dieselbe Collection nicht gleichzeitig, auch nicht in zwei Prozessen.
 * - **Die Lease ist zugleich Schreibmarke (Fencing).** `markRequested`,
 *   `markRegistered` und `markFailed` schreiben nur, solange `leaseUntil` noch
 *   der Wert aus der eigenen Übernahme ist. Dauert ein Aufruf länger als die
 *   Lease und hat ein anderer Prozess übernommen, oder wurde der Eintrag
 *   inzwischen entfernt, geht das veraltete Ergebnis ins Leere (Rückgabe
 *   `false`), statt einen neueren Zustand zu überschreiben. Einen zweiten
 *   Plattform-Auftrag verhindert dagegen nicht die Lease allein, sondern die
 *   deterministische Job-ID der Plattform.
 * - **„Plattform kennt sie"** heißt: Zustand `registration_requested` oder
 *   `registered`, oder `pending_registration`/`registration_failed` mit
 *   gesetzter `lastJobId` (das Nachfragen hat aufgegeben, ein Admin hat
 *   „erneut versuchen" gedrückt oder die Collection wurde wieder aufgenommen —
 *   der Auftrag existiert dort trotzdem). Nur dann wird aus einer Entfernung
 *   `pending_deregistration`, sonst `withdrawn`.
 * - **Adressen sind kleingeschrieben**, bevor sie hier ankommen. Der eindeutige
 *   Index würde sonst Prüfsummen- und Kleinschreibung als zwei Collections
 *   führen.
 * - Diese Collection trägt nur Betriebszustand. Sie schreibt nicht in
 *   `nft_metadata`, `marketplace_items` oder `nft_stats`, also braucht sie keine
 *   Invalidierung über `src/lib/cache.ts`.
 */

import type { Collection, Filter } from 'mongodb';

import { getCollection } from '@/lib/mongodb';

/** Name der MongoDB-Collection (ADR 0003). */
export const PLATFORM_REGISTRATIONS_COLLECTION = 'platform_collection_registrations';

/** Zustände laut ADR 0003. */
export type RegistrationStatus =
    | 'pending_registration'
    | 'registration_requested'
    | 'registered'
    | 'registration_failed'
    | 'reactivation_required'
    | 'pending_deregistration'
    | 'deregistration_reported'
    | 'withdrawn';

/** Ein Dokument je Collection und Chain. */
export type RegistrationDocument = {
    chainId: number;
    contractAddress: string;
    status: RegistrationStatus;
    firstSeenAt: Date;
    updatedAt: Date;
    registeredAt: Date | null;
    lastJobId: string | null;
    attempts: number;
    lastError: string | null;
    nextAttemptAt: Date | null;
    leaseUntil: Date | null;
    removedAt: Date | null;
    reportedAt: Date | null;
    reportedBy: string | null;
};

/** Identität einer Collection; die Adresse ist kleingeschrieben. */
export type RegistrationKey = {
    chainId: number;
    contractAddress: string;
};

/**
 * Zustände, in denen der Abgleich die Plattform ruft: zum ersten Mal oder zum
 * Nachfragen, ob der angenommene Auftrag fertig ist.
 */
export const CLAIMABLE_STATUSES: readonly RegistrationStatus[] = ['pending_registration', 'registration_requested'];

/** Zustände nach einer Entfernung; eine erneute Aufnahme beginnt von vorn. */
const REMOVED_STATUSES: readonly RegistrationStatus[] = ['pending_deregistration', 'deregistration_reported', 'withdrawn'];

/** Filter: die Plattform kennt die Collection und braucht eine Abmeldung (siehe Kopfkommentar). */
const KNOWN_TO_PLATFORM_FILTER: Filter<RegistrationDocument> = {
    $or: [
        { status: { $in: ['registration_requested', 'registered'] } },
        { status: { $in: ['pending_registration', 'registration_failed'] }, lastJobId: { $ne: null } },
    ],
};

/**
 * Sagt, ob die Plattform die Collection kennt (siehe Kopfkommentar).
 *
 * @param entry - Eintrag
 * @returns true, wenn eine Entfernung eine Abmeldung braucht
 */
export function isKnownToPlatform(entry: Pick<RegistrationDocument, 'status' | 'lastJobId'>): boolean {
    return (
        entry.status === 'registration_requested' ||
        entry.status === 'registered' ||
        ((entry.status === 'pending_registration' || entry.status === 'registration_failed') && entry.lastJobId !== null)
    );
}

/**
 * Zustände, in denen die Plattform nichts abzumelden hat. Wird in `markRemoved`
 * NACH dem Bekannt-Filter angewendet; ein Eintrag mit Job-ID ist dann schon
 * `pending_deregistration` und trifft hier nicht mehr.
 */
const NOT_KNOWN_TO_PLATFORM: readonly RegistrationStatus[] = [
    'pending_registration',
    'registration_failed',
    'reactivation_required',
];

/** Ergebnis eines gescheiterten Versuchs. */
export type FailureUpdate = {
    status: 'pending_registration' | 'registration_requested' | 'registration_failed' | 'reactivation_required';
    attempts: number;
    lastError: string;
    nextAttemptAt: Date | null;
};

/**
 * Zugriffe auf den Registrierungsstand. Als Schnittstelle, damit der Abgleich
 * ohne Datenbank testbar ist.
 */
export interface RegistrationStore {
    /** Alle Einträge einer Chain. */
    listForChain(chainId: number): Promise<RegistrationDocument[]>;
    /** Collection steht auf der Whitelist: anlegen, oder nach einer Entfernung neu beginnen. */
    markSeen(key: RegistrationKey, now: Date): Promise<void>;
    /** Atomare Übernahme mit Lease; null, wenn nicht fällig oder schon übernommen. */
    claim(key: RegistrationKey, now: Date, leaseMs: number): Promise<RegistrationDocument | null>;
    /** Plattform hat den Auftrag angenommen, er ist noch nicht fertig. false: Lease verloren. */
    markRequested(key: RegistrationKey, jobId: string, now: Date, lease: Date): Promise<boolean>;
    /** Plattform meldet den Auftrag als fertig. false: Lease verloren. */
    markRegistered(key: RegistrationKey, jobId: string, now: Date, lease: Date): Promise<boolean>;
    /** Versuch gescheitert. false: Lease verloren. */
    markFailed(key: RegistrationKey, update: FailureUpdate, now: Date, lease: Date): Promise<boolean>;
    /** Collection steht nicht mehr auf der Whitelist. */
    markRemoved(key: RegistrationKey, now: Date): Promise<void>;
    /** Admin hat die Abmeldung an die Plattform gemeldet (A4c-2). false: nicht pending_deregistration. */
    markReported(key: RegistrationKey, adminAddress: string, now: Date): Promise<boolean>;
    /** Admin stößt eine aufgegebene Registrierung erneut an (A4c-2). false: nicht registration_failed. */
    retryFailed(key: RegistrationKey, now: Date): Promise<boolean>;
}

/**
 * Baut den Filter für genau ein Dokument.
 *
 * @param key - Identität der Collection
 * @returns MongoDB-Filter
 */
function byKey(key: RegistrationKey): Filter<RegistrationDocument> {
    return { chainId: key.chainId, contractAddress: key.contractAddress };
}

/**
 * Baut den Filter für genau ein Dokument, dessen Lease noch die eigene ist.
 *
 * @param key - Identität der Collection
 * @param lease - `leaseUntil` aus der eigenen Übernahme
 * @returns MongoDB-Filter
 */
function byLease(key: RegistrationKey, lease: Date): Filter<RegistrationDocument> {
    return { ...byKey(key), leaseUntil: lease };
}

/**
 * Baut den Speicher über einer MongoDB-Collection.
 *
 * @param resolveCollection - liefert die Collection; einspeisbar für Tests
 * @returns der Speicher
 */
export function createMongoRegistrationStore(
    resolveCollection: () => Promise<Collection<RegistrationDocument>> = async () =>
        (await getCollection(PLATFORM_REGISTRATIONS_COLLECTION)) as unknown as Collection<RegistrationDocument>
): RegistrationStore {
    return {
        async listForChain(chainId) {
            const collection = await resolveCollection();
            return collection.find({ chainId }).toArray() as Promise<RegistrationDocument[]>;
        },

        async markSeen(key, now) {
            const collection = await resolveCollection();

            await collection.updateOne(
                byKey(key),
                {
                    $setOnInsert: {
                        ...key,
                        status: 'pending_registration',
                        firstSeenAt: now,
                        updatedAt: now,
                        registeredAt: null,
                        lastJobId: null,
                        attempts: 0,
                        lastError: null,
                        nextAttemptAt: null,
                        leaseUntil: null,
                        removedAt: null,
                        reportedAt: null,
                        reportedBy: null,
                    },
                },
                { upsert: true }
            );

            // Erneute Aufnahme nach einer Entfernung: von vorn. Die Plattform
            // antwortet idempotent, ein nochmaliger Aufruf legt keinen zweiten
            // Auftrag an (deterministische Job-ID).
            await collection.updateOne(
                { ...byKey(key), status: { $in: [...REMOVED_STATUSES] } },
                {
                    $set: {
                        status: 'pending_registration',
                        updatedAt: now,
                        attempts: 0,
                        lastError: null,
                        nextAttemptAt: null,
                        leaseUntil: null,
                        removedAt: null,
                        reportedAt: null,
                        reportedBy: null,
                    },
                }
            );
        },

        async claim(key, now, leaseMs) {
            const collection = await resolveCollection();

            return collection.findOneAndUpdate(
                {
                    ...byKey(key),
                    status: { $in: [...CLAIMABLE_STATUSES] },
                    $and: [
                        { $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }] },
                        { $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] },
                    ],
                },
                { $set: { leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now } },
                { returnDocument: 'after' }
            );
        },

        async markRequested(key, jobId, now, lease) {
            const collection = await resolveCollection();

            const result = await collection.updateOne(byLease(key, lease), {
                $set: {
                    status: 'registration_requested',
                    lastJobId: jobId,
                    lastError: null,
                    nextAttemptAt: null,
                    leaseUntil: null,
                    updatedAt: now,
                },
            });

            return result.matchedCount === 1;
        },

        async markRegistered(key, jobId, now, lease) {
            const collection = await resolveCollection();

            const result = await collection.updateOne(byLease(key, lease), {
                $set: {
                    status: 'registered',
                    lastJobId: jobId,
                    registeredAt: now,
                    lastError: null,
                    nextAttemptAt: null,
                    leaseUntil: null,
                    updatedAt: now,
                },
            });

            return result.matchedCount === 1;
        },

        async markFailed(key, update, now, lease) {
            const collection = await resolveCollection();

            const result = await collection.updateOne(byLease(key, lease), {
                $set: {
                    status: update.status,
                    attempts: update.attempts,
                    lastError: update.lastError,
                    nextAttemptAt: update.nextAttemptAt,
                    leaseUntil: null,
                    updatedAt: now,
                },
            });

            return result.matchedCount === 1;
        },

        async markRemoved(key, now) {
            const collection = await resolveCollection();

            await collection.updateOne(
                { ...byKey(key), ...KNOWN_TO_PLATFORM_FILTER },
                { $set: { status: 'pending_deregistration', removedAt: now, leaseUntil: null, updatedAt: now } }
            );
            await collection.updateOne(
                { ...byKey(key), status: { $in: [...NOT_KNOWN_TO_PLATFORM] } },
                { $set: { status: 'withdrawn', removedAt: now, leaseUntil: null, updatedAt: now } }
            );
        },

        async markReported(key, adminAddress, now) {
            const collection = await resolveCollection();

            const result = await collection.updateOne(
                { ...byKey(key), status: 'pending_deregistration' },
                { $set: { status: 'deregistration_reported', reportedAt: now, reportedBy: adminAddress, updatedAt: now } }
            );

            return result.matchedCount === 1;
        },

        async retryFailed(key, now) {
            const collection = await resolveCollection();

            // Die Job-ID bleibt stehen: kennt die Plattform den Auftrag schon,
            // meldet der nächste Aufruf ihn idempotent zurück.
            const result = await collection.updateOne(
                { ...byKey(key), status: 'registration_failed' },
                {
                    $set: {
                        status: 'pending_registration',
                        attempts: 0,
                        lastError: null,
                        nextAttemptAt: null,
                        leaseUntil: null,
                        updatedAt: now,
                    },
                }
            );

            return result.matchedCount === 1;
        },
    };
}
