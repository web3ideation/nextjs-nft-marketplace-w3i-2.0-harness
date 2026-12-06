/**
 * Datei: src/app/api/admin/platform-registrations/route.test.ts
 *
 * Zweck: Belegt die Admin-Route zum Registrierungsstand (A4c-2): Liste,
 * „als gemeldet markieren", „erneut versuchen", „Abgleich jetzt" und die
 * Ablehnungen.
 *
 * Wichtig:
 * - Der Speicher ist der echte Mongo-Speicher über der Nachbildung aus
 *   `src/lib/db/__fixtures__`; ersetzt sind nur der Zugriff auf MongoDB, die
 *   Admin-Prüfung, die Plattform-Konfiguration und der Abgleich selbst.
 * - Die Admin-Prüfung ist ersetzt, nicht übersprungen: Der Test „ohne Sitzung"
 *   lässt sie werfen und belegt, dass die Route sie wirklich anwendet.
 */

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { UnauthorizedError } from '@/lib/api/errors';
import { createFakeCollection } from '@/lib/db/__fixtures__/fake-mongo-collection';
import type { RegistrationDocument } from '@/lib/db/platform-registrations';

const CHAIN = 11155111;
const A = '0x1107eb26d47a5bf88e9a9f97cbc7ea38c3e1d7ec';
const B = '0x00000000000000000000000000000000deadbeef';

let fake = createFakeCollection<RegistrationDocument>();
let adminAddress: string | null = '0xadmin';
let platformConfigured = true;
const reconcile = vi.fn();

vi.mock('@/lib/mongodb', () => ({
    getCollection: vi.fn(async () => fake.collection),
}));

vi.mock('@/lib/middleware/auth', () => ({
    withAdmin: vi.fn(async (req: NextRequest) => {
        if (adminAddress === null) {
            throw new UnauthorizedError('Valid admin session required.');
        }
        req.userAddress = adminAddress;
        req.isAdmin = true;
    }),
    withAuth: vi.fn(),
}));

vi.mock('@/lib/nft-data-platform/config', () => ({
    isPlatformConfigured: () => platformConfigured,
}));

vi.mock('@/services/blockchain/rpc-config', () => ({
    getChainConfig: () => ({ chain: { id: CHAIN } }),
}));

vi.mock('@/services/nft-sync/platform-registration-sync', () => ({
    reconcilePlatformRegistrations: (...args: unknown[]) => reconcile(...args),
}));

const { GET, POST } = await import('@/app/api/admin/platform-registrations/route');

/**
 * Legt einen Eintrag direkt in der Nachbildung an.
 *
 * @param contractAddress - Adresse
 * @param status - Zustand
 * @param extra - weitere Felder
 */
function seed(contractAddress: string, status: RegistrationDocument['status'], extra: Partial<RegistrationDocument> = {}) {
    const now = new Date('2026-12-04T12:00:00Z');
    fake.rows.push({
        chainId: CHAIN,
        contractAddress,
        status,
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
        ...extra,
    });
}

/**
 * Baut eine Anfrage.
 *
 * @param method - HTTP-Methode
 * @param body - JSON-Body oder roher Text
 * @returns Anfrage
 */
function request(method: 'GET' | 'POST', body?: unknown): NextRequest {
    return new NextRequest('http://localhost/api/admin/platform-registrations', {
        method,
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 250)}` },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
}

beforeEach(() => {
    fake = createFakeCollection<RegistrationDocument>();
    adminAddress = '0xadmin';
    platformConfigured = true;
    reconcile.mockReset();
});

describe('GET', () => {
    it('liefert die Einträge nach Handlungsbedarf sortiert, ohne Lease', async () => {
        seed(A, 'registered');
        seed(B, 'pending_deregistration', { leaseUntil: new Date() });

        const response = await GET(request('GET'));
        const json = await response.json();

        expect(response.status).toBe(200);
        expect(json.data.chainId).toBe(CHAIN);
        expect(json.data.platformConfigured).toBe(true);
        expect(json.data.items.map((item: { contractAddress: string }) => item.contractAddress)).toEqual([B, A]);
        expect(json.data.items[0]).not.toHaveProperty('leaseUntil');
        expect(json.data.items[0].firstSeenAt).toBe('2026-12-04T12:00:00.000Z');
    });

    it('liefert eine leere Liste ohne Fehler', async () => {
        const json = await (await GET(request('GET'))).json();

        expect(json.data.items).toEqual([]);
    });

    it('lehnt ohne Admin-Sitzung ab', async () => {
        adminAddress = null;

        expect((await GET(request('GET'))).status).toBe(401);
    });
});

describe('POST mark_reported', () => {
    it('markiert und merkt sich den Admin', async () => {
        seed(B, 'pending_deregistration');

        const response = await POST(request('POST', { action: 'mark_reported', contractAddress: B.toUpperCase().replace('0X', '0x') }));

        expect(response.status).toBe(200);
        expect(fake.rows[0]).toMatchObject({ status: 'deregistration_reported', reportedBy: '0xadmin' });
    });

    it('antwortet 409, wenn der Eintrag nicht auf eine Abmeldung wartet', async () => {
        seed(A, 'registered');

        expect((await POST(request('POST', { action: 'mark_reported', contractAddress: A }))).status).toBe(409);
        expect(fake.rows[0]).toMatchObject({ status: 'registered' });
    });

    it('antwortet 404 für eine unbekannte Collection', async () => {
        expect((await POST(request('POST', { action: 'mark_reported', contractAddress: A }))).status).toBe(404);
    });
});

describe('POST retry', () => {
    it('setzt registration_failed zurück', async () => {
        seed(A, 'registration_failed', { attempts: 10, lastError: 'x' });

        expect((await POST(request('POST', { action: 'retry', contractAddress: A }))).status).toBe(200);
        expect(fake.rows[0]).toMatchObject({ status: 'pending_registration', attempts: 0 });
    });

    it('antwortet 409 für reactivation_required', async () => {
        seed(A, 'reactivation_required');

        expect((await POST(request('POST', { action: 'retry', contractAddress: A }))).status).toBe(409);
    });
});

describe('POST reconcile', () => {
    it('ruft den Abgleich und liefert sein Ergebnis', async () => {
        reconcile.mockResolvedValue({ skipped: false, whitelistSize: 2, requested: 1, registered: 0, failed: 0, removed: 0, removalsSuppressed: false });

        const json = await (await POST(request('POST', { action: 'reconcile' }))).json();

        expect(reconcile).toHaveBeenCalledTimes(1);
        expect(json.data.result).toMatchObject({ requested: 1 });
    });

    it('antwortet 409, wenn die Plattform nicht konfiguriert ist, und ruft nichts', async () => {
        platformConfigured = false;

        expect((await POST(request('POST', { action: 'reconcile' }))).status).toBe(409);
        expect(reconcile).not.toHaveBeenCalled();
    });
});

describe('POST Eingabe', () => {
    it.each([
        ['kein JSON', 'nicht-json'],
        ['unbekannte Aktion', { action: 'delete' }],
        ['fehlende Adresse', { action: 'retry' }],
        ['kaputte Adresse', { action: 'mark_reported', contractAddress: '0x123' }],
    ])('lehnt %s mit 400 ab', async (_label, body) => {
        expect((await POST(request('POST', body))).status).toBe(400);
    });

    it('lehnt ohne Admin-Sitzung ab, bevor etwas geändert wird', async () => {
        seed(B, 'pending_deregistration');
        adminAddress = null;

        expect((await POST(request('POST', { action: 'mark_reported', contractAddress: B }))).status).toBe(401);
        expect(fake.rows[0]).toMatchObject({ status: 'pending_deregistration' });
    });
});
