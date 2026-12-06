/**
 * Datei: src/services/nft-sync/platform-registration-sync.ts
 *
 * Zweck: Registriert jede Collection der Diamond-Whitelist an der NFT Data
 * Platform (V63) — über einen Abgleich „Whitelist gegen gespeicherten Stand",
 * beim Start der Hintergrunddienste und danach im festen Takt.
 *
 * Wird aufgerufen von:
 * - src/lib/init-services.ts (Start und Takt, nur bei konfigurierter Plattform)
 * - src/services/nft-sync/platform-registration-sync.test.ts
 * - src/app/api/admin/platform-registrations/route.ts („Abgleich jetzt", A4c-2)
 *
 * Wichtig:
 * - **Warum Abgleich und kein Event-Listener** (Entscheidung P9, 04.12.2026):
 *   Der Event-Listener läuft auch im Browser und hört per WebSocket, ohne
 *   verpasste Blöcke nachzulesen. Ein Whitelist-Ereignis während eines
 *   Neustarts ginge verloren. Der Abgleich heilt das beim nächsten Lauf von
 *   selbst. Begründung: `state/plan-v2-plattform-integration.md`, A4c, Nachtrag.
 * - **„Genau einmal" heißt: ein Plattform-Auftrag je Aufnahme.** Die Plattform
 *   vergibt eine deterministische Job-ID und meldet einen vorhandenen Auftrag
 *   mit seinem Zustand zurück, statt einen zweiten anzulegen (`enqueueQueueJob`,
 *   `packages/queue/src/index.ts` bei `cea0ea4`). Deshalb darf der Abgleich mit
 *   demselben Aufruf nachfragen, ob der Auftrag fertig ist. Ein HTTP-2xx heißt
 *   nur „angenommen"; erst `status: 'done'` heißt „registriert"
 *   (`mapBullMqStateToJobStatus`: completed → done, active → running, sonst
 *   queued).
 * - **Ein gescheiterter Plattform-Auftrag wird beim Nachfragen neu eingereiht**
 *   und kommt hier wieder als `queued` an. Von „noch in der Warteschlange" ist
 *   das nicht zu unterscheiden. Deshalb zählt auch jedes Nachfragen als Versuch,
 *   mit wachsendem Abstand und einer Obergrenze. Danach `registration_failed`
 *   mit `logger.error`, und Schluss mit automatischen Versuchen.
 * - **Eine gescheiterte Whitelist-Lesung ändert nichts.** Sie würde sonst
 *   aussehen wie „alle Collections entfernt" (Challenge A4c, B4). Aus demselben
 *   Grund wird bei einer leeren Liste nichts entfernt, solange die Plattform
 *   noch Collections von uns kennt.
 * - **Abmelden ist hier nur ein Zustand.** Eine entfernte Collection wird
 *   `pending_deregistration` und in der Admin-Ansicht (A4c-2) zur Meldung
 *   aufgelistet. Die Plattform wird dafür nicht gerufen (V63; die automatische
 *   Abschaltung ist Entscheidung E-A4c-1, offen).
 * - **Nur in diesem Prozess frisch.** `readWhitelistStrict` setzt den
 *   Zwischenspeicher des Filters hier neu, damit `queueCollectionRefresh` die
 *   eben aufgenommene Collection nicht still ablehnt (Challenge A4c, B3). Der
 *   Web-Prozess folgt nach seiner Frist von 60 Sekunden.
 */

import { logger } from '@/lib/logger';
import {
    createMongoRegistrationStore,
    isKnownToPlatform,
    type FailureUpdate,
    type RegistrationDocument,
    type RegistrationKey,
    type RegistrationStore,
} from '@/lib/db/platform-registrations';
import { isPlatformConfigured } from '@/lib/nft-data-platform/config';
import { isPlatformError, PlatformCollectionDisabledError } from '@/lib/nft-data-platform/errors';
import type { PlatformRefreshJobResponse } from '@/lib/nft-data-platform/types';
import { queueCollectionRefresh } from '@/lib/nft-data-platform/write';
import { readWhitelistStrict } from '@/services/blockchain/collection-whitelist';
import { getChainConfig } from '@/services/blockchain/rpc-config';

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 10;
const BACKOFF_BASE_MS = 60 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;
/** Länger als ein Plattform-Aufruf samt Wiederholungen dauern kann. */
const LEASE_MS = 2 * 60 * 1000;

/** Einspeisbare Umgebung, für Tests und für den Admin-Pfad aus A4c-2. */
export type RegistrationSyncDeps = {
    readWhitelist?: () => Promise<ReadonlySet<string>>;
    queueRefresh?: (identity: RegistrationKey) => Promise<PlatformRefreshJobResponse | null>;
    store?: RegistrationStore;
    chainId?: () => number;
    now?: () => Date;
    maxAttempts?: number;
};

/** Was ein Lauf getan hat; für Protokoll, Tests und die Admin-Antwort. */
export type ReconcileResult =
    | { skipped: true; reason: 'whitelist_read_failed' | 'reconcile_failed' | 'already_running' }
    | {
          skipped: false;
          whitelistSize: number;
          requested: number;
          registered: number;
          failed: number;
          removed: number;
          removalsSuppressed: boolean;
      };

/**
 * Liest eine positive ganze Zahl aus der Umgebung.
 *
 * @param raw - Rohwert
 * @param fallback - Standardwert
 * @returns die Zahl oder der Standardwert
 */
function parsePositiveInt(raw: string | undefined, fallback: number): number {
    if (raw === undefined || raw.trim() === '') {
        return fallback;
    }

    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Abstand bis zum nächsten Versuch: wächst mit jedem Versuch, mit Deckel.
 *
 * @param attempts - Zahl der bisherigen Versuche, mindestens 1
 * @returns Millisekunden
 */
export function backoffMs(attempts: number): number {
    return Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_MAX_MS);
}

/**
 * Beschreibt einen gefangenen Fehler kurz für `lastError`.
 *
 * @param error - gefangener Wert
 * @returns Code der Plattform oder Meldung
 */
function describeError(error: unknown): string {
    if (isPlatformError(error)) {
        return error.platformCode ?? `${error.name}${error.httpStatus ? ` ${error.httpStatus}` : ''}`;
    }

    return error instanceof Error ? error.message : String(error);
}

/**
 * Ruft die Plattform für einen übernommenen Eintrag und hält das Ergebnis fest.
 *
 * @param entry - übernommener Eintrag
 * @param deps - aufgelöste Umgebung
 * @returns welches Ergebnis eintrat
 */
async function processClaimed(
    entry: RegistrationDocument,
    deps: Required<RegistrationSyncDeps>
): Promise<'requested' | 'registered' | 'failed'> {
    const key: RegistrationKey = { chainId: entry.chainId, contractAddress: entry.contractAddress };
    const attempts = entry.attempts + 1;
    const now = deps.now();
    const lease = entry.leaseUntil;
    const keepStatus = entry.status === 'registration_requested' ? 'registration_requested' : 'pending_registration';

    if (lease === null) {
        // claim setzt die Lease immer; ohne sie dürfte hier niemand stehen.
        throw new Error('platform registration: Eintrag ohne Lease übernommen');
    }

    /**
     * Protokolliert, dass ein Ergebnis wegen verlorener Lease verworfen wurde.
     *
     * @param applied - Rückgabe des Speichers
     * @returns applied unverändert
     */
    const fenced = (applied: boolean): boolean => {
        if (!applied) {
            logger.warn({ ...key }, 'nft_data_platform_registration_lease_lost');
        }
        return applied;
    };

    /**
     * Hält einen Fehlschlag fest; nach der Höchstzahl endgültig.
     *
     * Der Eintrag bleibt in seinem Zustand (`keepStatus`), bis die Höchstzahl
     * erreicht ist.
     *
     * @param lastError - Grund
     */
    const fail = async (lastError: string): Promise<'failed'> => {
        const exhausted = attempts >= deps.maxAttempts;
        const update: FailureUpdate = exhausted
            ? { status: 'registration_failed', attempts, lastError, nextAttemptAt: null }
            : { status: keepStatus, attempts, lastError, nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)) };

        if (!fenced(await deps.store.markFailed(key, update, now, lease))) {
            return 'failed';
        }

        if (exhausted) {
            logger.error({ ...key, attempts, lastError }, 'nft_data_platform_registration_failed');
        } else {
            logger.warn({ ...key, attempts, lastError }, 'nft_data_platform_registration_retry');
        }

        return 'failed';
    };

    let response: PlatformRefreshJobResponse | null;

    try {
        response = await deps.queueRefresh(key);
    } catch (error) {
        if (error instanceof PlatformCollectionDisabledError) {
            const applied = await deps.store.markFailed(
                key,
                { status: 'reactivation_required', attempts, lastError: 'collection_disabled', nextAttemptAt: null },
                now,
                lease
            );
            if (!fenced(applied)) {
                return 'failed';
            }
            logger.warn({ ...key }, 'nft_data_platform_registration_collection_disabled');
            return 'failed';
        }

        return fail(describeError(error));
    }

    if (response === null) {
        // Der Filter in queueCollectionRefresh hat abgelehnt. Nach der frischen
        // Lesung sollte das nicht vorkommen; kommt es doch, ist es kein Erfolg.
        return fail('filtered_by_whitelist');
    }

    if (response.status === 'done') {
        if (!fenced(await deps.store.markRegistered(key, response.jobId, now, lease))) {
            return 'failed';
        }
        logger.info({ ...key, jobId: response.jobId }, 'nft_data_platform_registration_completed');
        return 'registered';
    }

    if (response.status === 'queued' || response.status === 'running') {
        if (entry.status === 'pending_registration') {
            if (!fenced(await deps.store.markRequested(key, response.jobId, now, lease))) {
                return 'failed';
            }
            logger.info({ ...key, jobId: response.jobId }, 'nft_data_platform_registration_requested');
            return 'requested';
        }

        // Nachfragen ohne Fortschritt zählt als Versuch, siehe Kopfkommentar.
        return fail(`job_${response.status}`);
    }

    return fail(`job_status_${response.status}`);
}

/** Läuft gerade ein Abgleich in diesem Prozess? */
let reconcileInFlight = false;

/**
 * Gleicht die Whitelist mit dem Registrierungsstand ab und registriert, was
 * fällig ist.
 *
 * Wirft nicht: Jeder Fehler endet als Protokollzeile und im Ergebnis. Ein
 * getakteter Dienst, der wirft, hört sonst still auf.
 *
 * @param overrides - einspeisbare Umgebung
 * @returns was der Lauf getan hat
 */
export async function reconcilePlatformRegistrations(overrides: RegistrationSyncDeps = {}): Promise<ReconcileResult> {
    if (reconcileInFlight) {
        return { skipped: true, reason: 'already_running' };
    }

    reconcileInFlight = true;

    try {
        const deps: Required<RegistrationSyncDeps> = {
            readWhitelist: overrides.readWhitelist ?? (() => readWhitelistStrict()),
            queueRefresh: overrides.queueRefresh ?? ((identity) => queueCollectionRefresh(identity)),
            store: overrides.store ?? createMongoRegistrationStore(),
            chainId: overrides.chainId ?? (() => getChainConfig().chain.id),
            now: overrides.now ?? (() => new Date()),
            maxAttempts:
                overrides.maxAttempts ??
                parsePositiveInt(process.env.PLATFORM_REGISTRATION_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS),
        };

        let whitelist: ReadonlySet<string>;

        try {
            whitelist = await deps.readWhitelist();
        } catch (error) {
            logger.error({ error: describeError(error) }, 'nft_data_platform_registration_whitelist_unavailable');
            return { skipped: true, reason: 'whitelist_read_failed' };
        }

        const chainId = deps.chainId();
        const existing = await deps.store.listForChain(chainId);

        for (const contractAddress of whitelist) {
            await deps.store.markSeen({ chainId, contractAddress }, deps.now());
        }

        let removed = 0;
        let removalsSuppressed = false;
        const vanished = existing.filter((entry) => !whitelist.has(entry.contractAddress));
        const platformKnowsSome = existing.some(isKnownToPlatform);

        if (whitelist.size === 0 && platformKnowsSome) {
            removalsSuppressed = true;
            logger.error({ chainId, known: existing.length }, 'nft_data_platform_registration_empty_whitelist');
        } else {
            for (const entry of vanished) {
                if (entry.status === 'deregistration_reported' || entry.status === 'withdrawn' || entry.status === 'pending_deregistration') {
                    continue;
                }

                await deps.store.markRemoved({ chainId, contractAddress: entry.contractAddress }, deps.now());
                removed += 1;
                logger.warn({ chainId, contractAddress: entry.contractAddress }, 'nft_data_platform_registration_removed');
            }
        }

        let requested = 0;
        let registered = 0;
        let failed = 0;

        for (const contractAddress of whitelist) {
            const claimed = await deps.store.claim({ chainId, contractAddress }, deps.now(), LEASE_MS);

            if (claimed === null) {
                continue;
            }

            const outcome = await processClaimed(claimed, deps);

            if (outcome === 'requested') requested += 1;
            if (outcome === 'registered') registered += 1;
            if (outcome === 'failed') failed += 1;
        }

        const result: ReconcileResult = {
            skipped: false,
            whitelistSize: whitelist.size,
            requested,
            registered,
            failed,
            removed,
            removalsSuppressed,
        };

        logger.info({ chainId, ...result }, 'nft_data_platform_registration_reconciled');
        return result;
    } catch (error) {
        // Datenbank nicht erreichbar oder Ähnliches: der nächste Takt versucht es erneut.
        logger.error({ error: describeError(error) }, 'nft_data_platform_registration_reconcile_failed');
        return { skipped: true, reason: 'reconcile_failed' };
    } finally {
        reconcileInFlight = false;
    }
}

/**
 * Getakteter Dienst um den Abgleich. Ein Lauf beim Start, dann im Takt.
 */
export class PlatformRegistrationSync {
    private intervalId: NodeJS.Timeout | null = null;

    /**
     * Startet den Dienst, wenn die Plattform konfiguriert ist.
     *
     * @returns true, wenn gestartet
     */
    start(): boolean {
        if (this.intervalId !== null) {
            return true;
        }

        if (!isPlatformConfigured()) {
            logger.info({}, 'nft_data_platform_registration_sync_not_started');
            return false;
        }

        const intervalMs = parsePositiveInt(process.env.PLATFORM_REGISTRATION_SYNC_INTERVAL_MS, DEFAULT_INTERVAL_MS);

        void reconcilePlatformRegistrations();
        this.intervalId = setInterval(() => {
            void reconcilePlatformRegistrations();
        }, intervalMs);

        logger.info({ intervalMs }, 'nft_data_platform_registration_sync_started');
        return true;
    }

    /** Hält den Dienst an. */
    stop(): void {
        if (this.intervalId !== null) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }
}

export const platformRegistrationSync = new PlatformRegistrationSync();
