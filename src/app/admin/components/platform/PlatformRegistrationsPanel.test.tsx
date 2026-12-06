/**
 * Datei: src/app/admin/components/platform/PlatformRegistrationsPanel.test.tsx
 *
 * Zweck: Belegt die Zustände der Admin-Ansicht zum Registrierungsstand (A4c-2):
 * leer, Fehler, nicht konfiguriert, Liste, und dass „Mark as reported" die
 * richtige Aktion schickt und danach neu lädt; „Reconcile now" meldet einen
 * übersprungenen Abgleich als Fehler, nicht als Erfolg.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformRegistrationsPanel, reconcileNotice } from '@/app/admin/components/platform/PlatformRegistrationsPanel';

const ADDRESS = '0x00000000000000000000000000000000deadbeef';

/**
 * Baut eine JSON-Antwort.
 *
 * @param body - Inhalt
 * @param status - HTTP-Status
 * @returns Antwort
 */
function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * Baut eine Listenantwort.
 *
 * @param items - Einträge
 * @param platformConfigured - ob die Plattform konfiguriert ist
 * @returns Antwort
 */
function list(items: unknown[], platformConfigured = true): Response {
    return json({ success: true, data: { chainId: 11155111, platformConfigured, items } });
}

const pending = {
    chainId: 11155111,
    contractAddress: ADDRESS,
    status: 'pending_deregistration',
    attempts: 0,
    lastError: null,
    lastJobId: 'job-1',
    firstSeenAt: '2026-12-01T12:00:00.000Z',
    registeredAt: null,
    nextAttemptAt: null,
    removedAt: '2026-12-04T12:00:00.000Z',
    reportedAt: null,
    reportedBy: null,
    updatedAt: '2026-12-04T12:00:00.000Z',
};

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('PlatformRegistrationsPanel', () => {
    it('zeigt den leeren Zustand', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => list([])));

        render(<PlatformRegistrationsPanel />);

        expect(await screen.findByText(/No registrations yet/)).toBeTruthy();
    });

    it('zeigt einen Ladefehler mit Retry', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => json({ success: false, error: 'Admin access required' }, 403)));

        render(<PlatformRegistrationsPanel />);

        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.getByText('Admin access required')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });

    it('sperrt „Reconcile now", wenn die Plattform nicht konfiguriert ist', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => list([], false)));

        render(<PlatformRegistrationsPanel />);

        expect(await screen.findByText(/Platform not configured/)).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Reconcile now' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('schickt mark_reported und lädt danach neu', async () => {
        const fetchMock = vi
            .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
            .mockResolvedValueOnce(list([pending]))
            .mockResolvedValueOnce(json({ success: true, data: { action: 'mark_reported' } }))
            .mockResolvedValueOnce(list([{ ...pending, status: 'deregistration_reported', reportedBy: '0xadmin' }]));
        vi.stubGlobal('fetch', fetchMock);

        render(<PlatformRegistrationsPanel />);
        const buttons = await screen.findAllByRole('button', { name: 'Mark as reported' });
        fireEvent.click(buttons[0]);

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
        const [, init] = fetchMock.mock.calls[1];
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ action: 'mark_reported', contractAddress: ADDRESS });
        expect(await screen.findByText('Marked as reported.')).toBeTruthy();
    });

    it('zeigt eine 409-Meldung, statt abzustürzen', async () => {
        const fetchMock = vi
            .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
            .mockResolvedValueOnce(list([pending]))
            .mockResolvedValueOnce(json({ success: false, error: 'Der Eintrag wartet nicht (mehr) auf eine Abmeldung.' }, 409))
            .mockResolvedValueOnce(list([]));
        vi.stubGlobal('fetch', fetchMock);

        render(<PlatformRegistrationsPanel />);
        fireEvent.click((await screen.findAllByRole('button', { name: 'Mark as reported' }))[0]);

        expect(await screen.findByText(/wartet nicht \(mehr\)/)).toBeTruthy();
    });

    it('meldet einen übersprungenen Abgleich als Fehler', async () => {
        const fetchMock = vi
            .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
            .mockResolvedValueOnce(list([]))
            .mockResolvedValueOnce(json({ success: true, data: { action: 'reconcile', result: { skipped: true, reason: 'already_running' } } }))
            .mockResolvedValueOnce(list([]));
        vi.stubGlobal('fetch', fetchMock);

        render(<PlatformRegistrationsPanel />);
        await screen.findByText(/No registrations yet/);
        fireEvent.click(screen.getByRole('button', { name: 'Reconcile now' }));

        expect(await screen.findByText(/already running/)).toBeTruthy();
        expect(screen.queryByText(/Reconcile finished/)).toBeNull();
    });
});

describe('reconcileNotice', () => {
    const done = { skipped: false as const, whitelistSize: 2, requested: 1, registered: 1, failed: 0, removed: 0, removalsSuppressed: false };

    it('meldet einen gelaufenen Abgleich mit Zahlen als Erfolg', () => {
        expect(reconcileNotice(done)).toEqual({ kind: 'ok', text: expect.stringContaining('1 requested, 1 registered') });
    });

    it.each(['already_running', 'whitelist_read_failed', 'reconcile_failed'] as const)('meldet skipped/%s als Fehler', (reason) => {
        expect(reconcileNotice({ skipped: true, reason }).kind).toBe('error');
    });

    it('warnt bei unterdrückten Entfernungen', () => {
        expect(reconcileNotice({ ...done, removalsSuppressed: true })).toMatchObject({ kind: 'error', text: expect.stringContaining('suppressed') });
    });

    it('meldet eine Antwort ohne Ergebnis als Fehler', () => {
        expect(reconcileNotice(undefined).kind).toBe('error');
    });
});
