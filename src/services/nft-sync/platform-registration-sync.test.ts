/**
 * Datei: src/services/nft-sync/platform-registration-sync.test.ts
 *
 * Zweck: Belegt den Registrierungsabgleich (A4c-1) an den Fällen aus dem GOAL
 * des Vertrags `state/tasks/a4c-1-registrierung-abgleich.md`.
 *
 * Wichtig:
 * - Speicher ist der echte Mongo-Speicher über einer Nachbildung der
 *   Collection, damit Abgleich und Filterlogik zusammen geprüft werden.
 * - Die Lease über zwei Prozesse ist in `src/lib/db/platform-registrations.test.ts`
 *   belegt (Block „claim — die Lease"). Hier geht es nur um die Sperre im Prozess.
 * - Die Plattform-Antworten folgen dem Code bei `cea0ea4`: `queued`, `running`,
 *   `done` (completed), und ein 409 `collection_disabled` als Wurf.
 */

import { describe, expect, it, vi } from 'vitest';

import { createFakeCollection } from '@/lib/db/__fixtures__/fake-mongo-collection';
import { createMongoRegistrationStore, type RegistrationDocument } from '@/lib/db/platform-registrations';
import {
    normalizePlatformFailure,
    PlatformUnavailableError,
} from '@/lib/nft-data-platform/errors';
import type { PlatformRefreshJobResponse } from '@/lib/nft-data-platform/types';
import {
    backoffMs,
    reconcilePlatformRegistrations,
    type RegistrationSyncDeps,
} from '@/services/nft-sync/platform-registration-sync';

const CHAIN = 11155111;
const A = '0x1107eb26d47a5bf88e9a9f97cbc7ea38c3e1d7ec';
const B = '0x00000000000000000000000000000000deadbeef';
const T0 = new Date('2026-12-04T12:00:00Z');

/**
 * Baut eine Plattform-Antwort.
 *
 * @param status - Auftragszustand
 * @returns Antwort wie aus `queueCollectionRefresh`
 */
function job(status: 'queued' | 'running' | 'done' | 'failed'): PlatformRefreshJobResponse {
    return { ok: true, jobId: 'job-1', queueJobId: 'q-1', status };
}

/**
 * Baut die Testumgebung.
 *
 * @param initialWhitelist - Whitelist beim ersten Lauf
 * @returns Umgebung, Zeilen, Aufrufzähler und Stellschrauben
 */
function harness(initialWhitelist: string[]) {
    const { collection, rows } = createFakeCollection<RegistrationDocument>();
    const store = createMongoRegistrationStore(async () => collection);
    let clock = T0;
    let whitelist: string[] | Error = initialWhitelist;
    const queueRefresh = vi.fn<(identity: { chainId: number; contractAddress: string }) => Promise<PlatformRefreshJobResponse | null>>(
        async () => job('queued')
    );

    const deps: RegistrationSyncDeps = {
        readWhitelist: async () => {
            if (whitelist instanceof Error) throw whitelist;
            return new Set(whitelist);
        },
        queueRefresh,
        store,
        chainId: () => CHAIN,
        now: () => clock,
        maxAttempts: 3,
    };

    return {
        deps,
        rows,
        queueRefresh,
        row: (address: string) => rows.find((entry) => entry.contractAddress === address),
        setWhitelist: (next: string[] | Error) => {
            whitelist = next;
        },
        advance: (ms: number) => {
            clock = new Date(clock.getTime() + ms);
        },
    };
}

describe('Registrierung', () => {
    it('ruft für eine neue Collection genau einmal und merkt sich den Auftrag', async () => {
        const h = harness([A]);

        const result = await reconcilePlatformRegistrations(h.deps);

        expect(h.queueRefresh).toHaveBeenCalledTimes(1);
        expect(h.queueRefresh).toHaveBeenCalledWith({ chainId: CHAIN, contractAddress: A });
        expect(h.row(A)).toMatchObject({ status: 'registration_requested', lastJobId: 'job-1' });
        expect(result).toMatchObject({ skipped: false, requested: 1 });
    });

    it('fragt nach und setzt registered, sobald die Plattform done meldet', async () => {
        const h = harness([A]);
        await reconcilePlatformRegistrations(h.deps);
        h.queueRefresh.mockResolvedValueOnce(job('done'));

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'registered' });
        expect(h.row(A)?.registeredAt).toEqual(T0);
    });

    it('ruft eine registrierte Collection nicht erneut', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(job('done'));
        await reconcilePlatformRegistrations(h.deps);

        await reconcilePlatformRegistrations(h.deps);
        h.advance(24 * 60 * 60 * 1000);
        await reconcilePlatformRegistrations(h.deps);

        expect(h.queueRefresh).toHaveBeenCalledTimes(1);
    });

    it('lässt einen zweiten Lauf im selben Prozess aus, solange einer läuft', async () => {
        const h = harness([A]);

        const [first, second] = await Promise.all([
            reconcilePlatformRegistrations(h.deps),
            reconcilePlatformRegistrations(h.deps),
        ]);

        expect([first, second]).toContainEqual({ skipped: true, reason: 'already_running' });
    });
});

describe('Fehlschläge', () => {
    it('bleibt bei 503 in pending_registration und wartet den Abstand ab', async () => {
        const h = harness([A]);
        h.queueRefresh.mockRejectedValueOnce(new PlatformUnavailableError('down', 503, null));

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'pending_registration', attempts: 1, lastError: 'PlatformUnavailableError 503' });

        h.advance(backoffMs(1) - 1);
        await reconcilePlatformRegistrations(h.deps);
        expect(h.queueRefresh).toHaveBeenCalledTimes(1);

        h.advance(1);
        await reconcilePlatformRegistrations(h.deps);
        expect(h.queueRefresh).toHaveBeenCalledTimes(2);
    });

    it('zählt null aus dem Filter als Fehlschlag, nicht als Erfolg', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(null);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'pending_registration', attempts: 1, lastError: 'filtered_by_whitelist' });
    });

    it('gibt nach der Höchstzahl auf: registration_failed, keine weiteren Aufrufe', async () => {
        const h = harness([A]);
        h.queueRefresh.mockRejectedValue(new PlatformUnavailableError('down', 503, null));

        for (let run = 0; run < 3; run += 1) {
            await reconcilePlatformRegistrations(h.deps);
            h.advance(backoffMs(run + 1));
        }
        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'registration_failed', attempts: 3 });
        expect(h.queueRefresh).toHaveBeenCalledTimes(3);
    });

    it('zählt Nachfragen ohne Fortschritt als Versuch, weil ein gescheiterter Auftrag als queued zurückkommt', async () => {
        const h = harness([A]);
        await reconcilePlatformRegistrations(h.deps);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'registration_requested', attempts: 1, lastError: 'job_queued' });
    });

    it('macht aus 409 collection_disabled reactivation_required und versucht es nicht erneut', async () => {
        const h = harness([A]);
        h.queueRefresh.mockRejectedValueOnce(normalizePlatformFailure(409, { ok: false, error: 'collection_disabled' }));

        await reconcilePlatformRegistrations(h.deps);
        h.advance(24 * 60 * 60 * 1000);
        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'reactivation_required', lastError: 'collection_disabled' });
        expect(h.queueRefresh).toHaveBeenCalledTimes(1);
    });
});

describe('Zustand bleibt bei Fehlschlag', () => {
    it('setzt einen angenommenen Auftrag bei null nicht auf pending_registration zurück', async () => {
        const h = harness([A]);
        await reconcilePlatformRegistrations(h.deps);
        h.queueRefresh.mockResolvedValueOnce(null);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'registration_requested', lastError: 'filtered_by_whitelist' });
    });

    it('meldet eine aufgegebene, aber angenommene Collection nach Entfernung zur Abmeldung', async () => {
        const h = harness([A]);
        await reconcilePlatformRegistrations(h.deps);
        for (let run = 1; run <= 3; run += 1) {
            h.advance(backoffMs(run));
            await reconcilePlatformRegistrations(h.deps);
        }
        expect(h.row(A)).toMatchObject({ status: 'registration_failed', lastJobId: 'job-1' });
        h.setWhitelist([B]);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'pending_deregistration' });
    });

    it('verwirft das Ergebnis eines Aufrufs, der länger als die Lease dauerte', async () => {
        const h = harness([A]);
        h.queueRefresh.mockImplementationOnce(async () => {
            h.advance(3 * 60 * 1000);
            await h.deps.store!.claim({ chainId: CHAIN, contractAddress: A }, new Date(T0.getTime() + 3 * 60 * 1000), 60_000);
            return job('queued');
        });

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'pending_registration', lastJobId: null });
    });
});

describe('Entfernung von der Whitelist', () => {
    it('macht aus einer registrierten Collection pending_deregistration, ohne die Plattform zu rufen', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(job('done'));
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist([B]);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'pending_deregistration' });
        expect(h.queueRefresh.mock.calls.filter(([identity]) => identity.contractAddress === A)).toHaveLength(1);
    });

    it('macht aus einer noch nicht angenommenen Collection withdrawn', async () => {
        const h = harness([A]);
        h.queueRefresh.mockRejectedValueOnce(new PlatformUnavailableError('down', 503, null));
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist([B]);

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'withdrawn' });
    });

    it('beginnt nach erneuter Aufnahme von vorn', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(job('done'));
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist([B]);
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist([A, B]);
        h.queueRefresh.mockResolvedValue(job('done'));

        await reconcilePlatformRegistrations(h.deps);

        expect(h.row(A)).toMatchObject({ status: 'registered' });
    });
});

describe('Schutz vor Fehllesungen', () => {
    it('ändert nichts, wenn die Whitelist-Lesung wirft', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(job('done'));
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist(new Error('RPC down'));

        const result = await reconcilePlatformRegistrations(h.deps);

        expect(result).toEqual({ skipped: true, reason: 'whitelist_read_failed' });
        expect(h.row(A)).toMatchObject({ status: 'registered' });
    });

    it('entfernt bei leerer Liste nichts, solange die Plattform Collections von uns kennt', async () => {
        const h = harness([A]);
        h.queueRefresh.mockResolvedValueOnce(job('done'));
        await reconcilePlatformRegistrations(h.deps);
        h.setWhitelist([]);

        const result = await reconcilePlatformRegistrations(h.deps);

        expect(result).toMatchObject({ skipped: false, removalsSuppressed: true, removed: 0 });
        expect(h.row(A)).toMatchObject({ status: 'registered' });
    });

    it('meldet einen Datenbankfehler, statt zu werfen', async () => {
        const h = harness([A]);
        const broken: RegistrationSyncDeps = {
            ...h.deps,
            store: { ...h.deps.store!, listForChain: async () => { throw new Error('mongo down'); } },
        };

        await expect(reconcilePlatformRegistrations(broken)).resolves.toEqual({ skipped: true, reason: 'reconcile_failed' });
    });
});

describe('backoffMs', () => {
    it('wächst und hat einen Deckel', () => {
        expect(backoffMs(1)).toBe(60_000);
        expect(backoffMs(2)).toBe(120_000);
        expect(backoffMs(20)).toBe(60 * 60 * 1000);
    });
});
