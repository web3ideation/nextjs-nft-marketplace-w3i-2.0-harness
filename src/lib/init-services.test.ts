/**
 * Datei: src/lib/init-services.test.ts
 *
 * Zweck: Belegt, dass die Hintergrunddienste pro Prozess nur einmal starten,
 * auch wenn `init-services` zweimal als eigene Modulinstanz geladen wird.
 * Genau das passiert in Next: `src/instrumentation.ts` liegt in einer eigenen
 * Webpack-Schicht, die API-Routen (Import von dev-services-auto-start) in einer
 * anderen. Der Test bildet das mit `vi.resetModules()` nach.
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`, `npm run check`)
 *
 * Wichtig:
 * - NFT-Sync und Bild-Anreicherung sind ersetzt; gezählt wird `start()`.
 * - `window` wird auf undefined gestubbt, weil `initializeBackgroundServices`
 *   unter jsdom sonst sofort zurückkehrt (die globale Vitest-Umgebung ist jsdom,
 *   ihr Setup braucht Browser-Globals, deshalb kein Umgebungswechsel).
 * - Der Start-Status liegt auf globalThis; `afterEach` räumt ihn ab, sonst
 *   hängen die Tests voneinander ab.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const syncStart = vi.fn(async () => undefined);

vi.mock('@/services/nft-sync', () => ({
    getNFTSyncService: () => ({ start: syncStart, getStatus: () => ({ isRunning: true }) }),
}));

vi.mock('@/services/nft-sync/image-enrichment-sync', () => ({
    imageEnrichmentSync: { start: vi.fn() },
}));

const STARTUP_STATE_KEY = Symbol.for('w3i.backgroundServices.startupState');
const disabledExtras = {
    enableIndexSetup: false,
    enableMarketplacePrewarm: false,
    enableImagePrewarm: false,
    enableImageEnrichment: false,
} as const;

/**
 * Lädt init-services als frische Modulinstanz, wie es eine zweite Webpack-Schicht täte.
 * @returns Die exportierte Startfunktion dieser Instanz
 */
async function loadFreshInitServices() {
    vi.resetModules();
    const mod = await import('@/lib/init-services');
    return mod.initializeBackgroundServices;
}

describe('initializeBackgroundServices', () => {
    beforeEach(() => {
        syncStart.mockClear();
        vi.stubGlobal('window', undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        delete (globalThis as Record<symbol, unknown>)[STARTUP_STATE_KEY];
    });

    it('startet über zwei getrennte Modulinstanzen hinweg nur einmal', async () => {
        const fromInstrumentation = await loadFreshInitServices();
        const fromRoute = await loadFreshInitServices();
        expect(fromInstrumentation).not.toBe(fromRoute);

        await fromInstrumentation({ runtimeRole: 'all', waitForReady: true, ...disabledExtras });
        await fromRoute({ runtimeRole: 'all', waitForReady: true, ...disabledExtras });

        expect(syncStart).toHaveBeenCalledTimes(1);
    });

    it('startet bei parallelen Aufrufen nur einmal', async () => {
        const init = await loadFreshInitServices();

        await Promise.all([
            init({ runtimeRole: 'all', waitForReady: true, ...disabledExtras }),
            init({ runtimeRole: 'all', waitForReady: true, ...disabledExtras }),
        ]);

        expect(syncStart).toHaveBeenCalledTimes(1);
    });

    it('startet in der Rolle web nichts', async () => {
        const init = await loadFreshInitServices();

        await init({ runtimeRole: 'web', waitForReady: true, ...disabledExtras });

        expect(syncStart).not.toHaveBeenCalled();
    });
});
