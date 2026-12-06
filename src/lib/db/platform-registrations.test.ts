/**
 * Datei: src/lib/db/platform-registrations.test.ts
 *
 * Zweck: Belegt die Zustandsübergänge des Registrierungsspeichers (ADR 0003)
 * und die Lease, an der „genau einmal" über zwei Prozesse hängt.
 *
 * Wichtig:
 * - Läuft gegen die Speicher-Nachbildung aus `__fixtures__`, nicht gegen eine
 *   echte MongoDB. Belegt wird die Logik der Filter und Updates; dass MongoDB
 *   `findOneAndUpdate` atomar ausführt, ist Eigenschaft der Datenbank.
 */

import { describe, expect, it } from 'vitest';

import { createFakeCollection } from '@/lib/db/__fixtures__/fake-mongo-collection';
import {
    createMongoRegistrationStore,
    isKnownToPlatform,
    type RegistrationDocument,
    type RegistrationKey,
} from '@/lib/db/platform-registrations';

const KEY: RegistrationKey = { chainId: 11155111, contractAddress: '0x1107eb26d47a5bf88e9a9f97cbc7ea38c3e1d7ec' };
const T0 = new Date('2026-12-04T12:00:00Z');
const LEASE_MS = 60_000;

/**
 * Baut Speicher und Zeilen.
 *
 * @returns Speicher und direkter Zugriff auf die Zeilen
 */
function setup() {
    const { collection, rows } = createFakeCollection<RegistrationDocument>();
    const store = createMongoRegistrationStore(async () => collection);
    return { store, rows };
}

/**
 * Verschiebt eine Zeit.
 *
 * @param base - Ausgangszeit
 * @param ms - Millisekunden
 * @returns neue Zeit
 */
function later(base: Date, ms: number): Date {
    return new Date(base.getTime() + ms);
}

describe('markSeen', () => {
    it('legt einen neuen Eintrag als pending_registration an', async () => {
        const { store, rows } = setup();

        await store.markSeen(KEY, T0);

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ ...KEY, status: 'pending_registration', attempts: 0, firstSeenAt: T0 });
    });

    it('verändert einen registrierten Eintrag nicht', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        const claimed = await store.claim(KEY, T0, LEASE_MS);
        await store.markRegistered(KEY, 'job-1', T0, claimed!.leaseUntil!);

        await store.markSeen(KEY, later(T0, 1000));

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ status: 'registered', firstSeenAt: T0 });
    });

    it.each(['pending_deregistration', 'deregistration_reported', 'withdrawn'] as const)(
        'beginnt nach %s von vorn',
        async (status) => {
            const { store, rows } = setup();
            await store.markSeen(KEY, T0);
            rows[0].status = status;
            rows[0].attempts = 4;

            await store.markSeen(KEY, later(T0, 1000));

            expect(rows[0]).toMatchObject({ status: 'pending_registration', attempts: 0, removedAt: null });
        }
    );
});

describe('claim — die Lease', () => {
    it('übernimmt einen fälligen Eintrag genau einmal', async () => {
        const { store } = setup();
        await store.markSeen(KEY, T0);

        const [first, second] = await Promise.all([
            store.claim(KEY, T0, LEASE_MS),
            store.claim(KEY, T0, LEASE_MS),
        ]);

        expect([first, second].filter((result) => result !== null)).toHaveLength(1);
    });

    it('gibt den Eintrag nach Ablauf der Lease wieder frei', async () => {
        const { store } = setup();
        await store.markSeen(KEY, T0);
        await store.claim(KEY, T0, LEASE_MS);

        expect(await store.claim(KEY, later(T0, LEASE_MS - 1), LEASE_MS)).toBeNull();
        expect(await store.claim(KEY, later(T0, LEASE_MS + 1), LEASE_MS)).not.toBeNull();
    });

    it('übernimmt nicht vor nextAttemptAt', async () => {
        const { store } = setup();
        await store.markSeen(KEY, T0);
        const claimed = await store.claim(KEY, T0, LEASE_MS);
        await store.markFailed(
            KEY,
            { status: 'pending_registration', attempts: 1, lastError: 'x', nextAttemptAt: later(T0, 5000) },
            T0,
            claimed!.leaseUntil!
        );

        expect(await store.claim(KEY, later(T0, 4999), LEASE_MS)).toBeNull();
        expect(await store.claim(KEY, later(T0, 5000), LEASE_MS)).not.toBeNull();
    });

    it.each(['registered', 'registration_failed', 'reactivation_required', 'pending_deregistration', 'withdrawn'] as const)(
        'übernimmt %s nicht',
        async (status) => {
            const { store, rows } = setup();
            await store.markSeen(KEY, T0);
            rows[0].status = status;

            expect(await store.claim(KEY, T0, LEASE_MS)).toBeNull();
        }
    );

    it('übernimmt registration_requested zum Nachfragen', async () => {
        const { store } = setup();
        await store.markSeen(KEY, T0);
        const first = await store.claim(KEY, T0, LEASE_MS);
        await store.markRequested(KEY, 'job-1', T0, first!.leaseUntil!);

        expect(await store.claim(KEY, T0, LEASE_MS)).toMatchObject({ status: 'registration_requested' });
    });
});

describe('markRemoved', () => {
    it.each(['registration_requested', 'registered'] as const)('macht aus %s pending_deregistration', async (status) => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = status;

        await store.markRemoved(KEY, later(T0, 1000));

        expect(rows[0]).toMatchObject({ status: 'pending_deregistration', removedAt: later(T0, 1000) });
    });

    it.each(['pending_registration', 'registration_failed', 'reactivation_required'] as const)(
        'macht aus %s withdrawn',
        async (status) => {
            const { store, rows } = setup();
            await store.markSeen(KEY, T0);
            rows[0].status = status;

            await store.markRemoved(KEY, T0);

            expect(rows[0]).toMatchObject({ status: 'withdrawn' });
        }
    );

    it('lässt deregistration_reported stehen', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = 'deregistration_reported';

        await store.markRemoved(KEY, T0);

        expect(rows[0]).toMatchObject({ status: 'deregistration_reported' });
    });
});

describe('Fencing — ein veraltetes Ergebnis überschreibt nichts', () => {
    it('verwirft das Ergebnis, wenn nach Ablauf der Lease ein anderer übernommen hat', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        const slow = await store.claim(KEY, T0, LEASE_MS);
        const fast = await store.claim(KEY, later(T0, LEASE_MS + 1), LEASE_MS);
        await store.markRegistered(KEY, 'job-1', later(T0, LEASE_MS + 2), fast!.leaseUntil!);

        const applied = await store.markRequested(KEY, 'job-1', later(T0, LEASE_MS + 3), slow!.leaseUntil!);

        expect(applied).toBe(false);
        expect(rows[0]).toMatchObject({ status: 'registered' });
    });

    it('verwirft das Ergebnis, wenn der Eintrag während des Aufrufs entfernt wurde', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        const first = await store.claim(KEY, T0, LEASE_MS);
        await store.markRequested(KEY, 'job-1', T0, first!.leaseUntil!);
        const second = await store.claim(KEY, later(T0, 1000), LEASE_MS);
        await store.markRemoved(KEY, later(T0, 2000));

        const applied = await store.markRegistered(KEY, 'job-1', later(T0, 3000), second!.leaseUntil!);

        expect(applied).toBe(false);
        expect(rows[0]).toMatchObject({ status: 'pending_deregistration' });
    });
});

describe('„Plattform kennt sie" bei registration_failed', () => {
    it('macht aus registration_failed mit Job-ID pending_deregistration', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = 'registration_failed';
        rows[0].lastJobId = 'job-1';

        await store.markRemoved(KEY, T0);

        expect(rows[0]).toMatchObject({ status: 'pending_deregistration' });
    });

    it('macht aus registration_failed ohne Job-ID withdrawn', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = 'registration_failed';

        await store.markRemoved(KEY, T0);

        expect(rows[0]).toMatchObject({ status: 'withdrawn' });
    });

    it('macht aus pending_registration mit Job-ID (nach „erneut versuchen") pending_deregistration', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        Object.assign(rows[0], { status: 'registration_failed', lastJobId: 'job-1' });
        await store.retryFailed(KEY, T0);

        await store.markRemoved(KEY, later(T0, 1000));

        expect(rows[0]).toMatchObject({ status: 'pending_deregistration' });
        expect(isKnownToPlatform({ status: 'pending_registration', lastJobId: 'job-1' })).toBe(true);
        expect(isKnownToPlatform({ status: 'pending_registration', lastJobId: null })).toBe(false);
    });
});

describe('Admin-Aktionen (A4c-2)', () => {
    it('markReported wandelt nur pending_deregistration und merkt sich den Admin', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = 'pending_deregistration';

        expect(await store.markReported(KEY, '0xadmin', later(T0, 1000))).toBe(true);
        expect(rows[0]).toMatchObject({ status: 'deregistration_reported', reportedBy: '0xadmin', reportedAt: later(T0, 1000) });
        expect(await store.markReported(KEY, '0xadmin', later(T0, 2000))).toBe(false);
    });

    it.each(['registered', 'pending_registration', 'withdrawn'] as const)('markReported lässt %s stehen', async (status) => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        rows[0].status = status;

        expect(await store.markReported(KEY, '0xadmin', T0)).toBe(false);
        expect(rows[0]).toMatchObject({ status });
    });

    it('retryFailed setzt registration_failed zurück, die Job-ID bleibt', async () => {
        const { store, rows } = setup();
        await store.markSeen(KEY, T0);
        Object.assign(rows[0], { status: 'registration_failed', attempts: 10, lastError: 'x', lastJobId: 'job-1' });

        expect(await store.retryFailed(KEY, T0)).toBe(true);
        expect(rows[0]).toMatchObject({ status: 'pending_registration', attempts: 0, lastError: null, lastJobId: 'job-1' });
        expect(await store.claim(KEY, T0, LEASE_MS)).not.toBeNull();
    });

    it.each(['registered', 'reactivation_required', 'pending_deregistration'] as const)(
        'retryFailed lässt %s stehen',
        async (status) => {
            const { store, rows } = setup();
            await store.markSeen(KEY, T0);
            rows[0].status = status;

            expect(await store.retryFailed(KEY, T0)).toBe(false);
            expect(rows[0]).toMatchObject({ status });
        }
    );
});
