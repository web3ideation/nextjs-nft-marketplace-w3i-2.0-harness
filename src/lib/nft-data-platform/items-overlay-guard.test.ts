/**
 * Datei: src/lib/nft-data-platform/items-overlay-guard.test.ts
 *
 * Zweck: Belegt den Schutz der Überlagerung (A11b) gegen den **echten**
 * `shared-cache` im Prozess-Rückfall: Ausfall-Merker setzen, lesen und
 * ablaufen lassen, Pause je Identität, Hash der Seitenmenge, TTL als ganze
 * Sekunden, Round-Trip der Seitenmengen-Werte.
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`, `npm run check`)
 *
 * Wichtig:
 * - **Kein Redis.** `REDIS_URL` wird vor dem Import entfernt, damit
 *   `shared-cache` seinen Prozessspeicher nutzt — derselbe Pfad, der ohne
 *   Redis in der Produktion gilt. Der Ablauf wird mit falschen Uhren geprüft.
 * - Der lokale Rückfall ist ein Modulzustand; jeder Test nutzt eigene
 *   Schlüssel oder räumt mit `deleteSharedCacheValue` auf.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CachedPageOverlay } from '@/lib/nft-data-platform/items-overlay-guard';

delete process.env.REDIS_URL;

const { deleteSharedCacheValue, getSharedCacheValue } = await import('@/lib/redis/shared-cache');
const {
    DISCOVER_RETRY_PAUSE_MS,
    PAGE_OVERLAY_KEY_PREFIX,
    PAGE_OVERLAY_TTL_MS,
    PLATFORM_DOWN_KEY,
    PLATFORM_DOWN_TTL_MS,
    filterPaused,
    getPageOverlay,
    isPlatformMarkedDown,
    markPaused,
    markPlatformDown,
    pageOverlayKeyFor,
    pauseKeyFor,
    setPageOverlay,
    toTtlSeconds,
} = await import('@/lib/nft-data-platform/items-overlay-guard');

const KEY_A = '11155111:0xabc:1';
const KEY_B = '11155111:0xabc:2';
const KEY_C = '11155111:0xabc:3';

beforeEach(async () => {
    vi.useFakeTimers();
    await deleteSharedCacheValue(PLATFORM_DOWN_KEY);
    for (const key of [KEY_A, KEY_B, KEY_C]) {
        await deleteSharedCacheValue(pauseKeyFor(key));
    }
});

afterEach(() => {
    vi.useRealTimers();
});

describe('toTtlSeconds', () => {
    it('liefert ganze Sekunden, aufgerundet und mindestens 1', () => {
        expect(toTtlSeconds(60_000)).toBe(60);
        expect(toTtlSeconds(1_500)).toBe(2);
        expect(toTtlSeconds(1)).toBe(1);
        expect(toTtlSeconds(0)).toBe(1);
        expect(Number.isInteger(toTtlSeconds(PAGE_OVERLAY_TTL_MS))).toBe(true);
        expect(Number.isInteger(toTtlSeconds(DISCOVER_RETRY_PAUSE_MS))).toBe(true);
    });

    it('nennt die drei Dauern mit den Werten aus dem Vertrag', () => {
        expect(toTtlSeconds(PLATFORM_DOWN_TTL_MS)).toBe(60);
        expect(toTtlSeconds(DISCOVER_RETRY_PAUSE_MS)).toBe(600);
        expect(toTtlSeconds(PAGE_OVERLAY_TTL_MS)).toBe(30);
    });
});

describe('Ausfall-Merker', () => {
    it('ist ungesetzt, wird gesetzt und läuft nach 60 s ab', async () => {
        expect(await isPlatformMarkedDown()).toBe(false);

        await markPlatformDown();
        expect(await isPlatformMarkedDown()).toBe(true);

        vi.advanceTimersByTime(PLATFORM_DOWN_TTL_MS - 1);
        expect(await isPlatformMarkedDown()).toBe(true);

        vi.advanceTimersByTime(1);
        expect(await isPlatformMarkedDown()).toBe(false);
    });
});

describe('Pause je Identität', () => {
    it('pausiert nur die markierten und lässt die übrigen in Reihenfolge durch', async () => {
        await markPaused([KEY_B]);

        expect(await filterPaused([KEY_A, KEY_B, KEY_C])).toEqual({
            active: [KEY_A, KEY_C],
            paused: [KEY_B],
        });
    });

    it('läuft nach zehn Minuten ab', async () => {
        await markPaused([KEY_A]);

        vi.advanceTimersByTime(DISCOVER_RETRY_PAUSE_MS - 1);
        expect((await filterPaused([KEY_A])).paused).toEqual([KEY_A]);

        vi.advanceTimersByTime(1);
        expect((await filterPaused([KEY_A])).paused).toEqual([]);
    });

    it('baut den Schlüssel aus chainId, kleingeschriebener Adresse und Token-ID', () => {
        expect(pauseKeyFor('11155111:0xABC:7')).toBe('platform:discover:pause:11155111:0xabc:7');
    });

    it('ruft bei leerer Liste nichts', async () => {
        await expect(markPaused([])).resolves.toBeUndefined();
        expect(await filterPaused([])).toEqual({ active: [], paused: [] });
    });
});

describe('Seitenmengen-Cache', () => {
    it('bildet den Schlüssel unabhängig von Reihenfolge und Dubletten, stabil über Aufrufe', () => {
        const key = pageOverlayKeyFor([KEY_A, KEY_B, KEY_C]);

        expect(pageOverlayKeyFor([KEY_C, KEY_A, KEY_B])).toBe(key);
        expect(pageOverlayKeyFor([KEY_B, KEY_A, KEY_C, KEY_A])).toBe(key);
        expect(key).toMatch(new RegExp(`^${PAGE_OVERLAY_KEY_PREFIX}[0-9a-f]{64}$`));
        expect(pageOverlayKeyFor([KEY_A, KEY_B])).not.toBe(key);
    });

    it('bringt den Wert als Plain-Object zurück (Round-Trip über den echten shared-cache)', async () => {
        const value: CachedPageOverlay = {
            overlays: {
                [KEY_A]: {
                    metadata: {
                        name: 'Plattform 1',
                        description: '',
                        image: 'https://cdn.example.test/1.webp',
                        imageOriginal: null,
                        images: {
                            original: 'https://cdn.example.test/1.png',
                            optimized: 'https://cdn.example.test/1.webp',
                            thumbnail: null,
                        },
                        imageMeta: { width: null, height: null, mimeType: null },
                        blurDataURL: null,
                        externalUrl: null,
                        animationUrl: null,
                        attributes: [],
                    },
                    contract: { name: 'Sammlung', symbol: 'SYM' },
                },
            },
            notOverlaid: [KEY_B],
        };

        await setPageOverlay([KEY_B, KEY_A], value);
        const cached = await getPageOverlay([KEY_A, KEY_B]);

        expect(cached).toEqual(value);
        expect(Object.getPrototypeOf(cached)).toBe(Object.prototype);
    });

    it('läuft nach 30 s ab', async () => {
        await setPageOverlay([KEY_C], { overlays: {}, notOverlaid: [KEY_C] });

        vi.advanceTimersByTime(PAGE_OVERLAY_TTL_MS - 1);
        expect(await getPageOverlay([KEY_C])).not.toBeNull();

        vi.advanceTimersByTime(1);
        expect(await getPageOverlay([KEY_C])).toBeNull();
    });

    it('zählt einen fehlenden Eintrag als Miss', async () => {
        expect(await getPageOverlay(['11155111:0xabc:999'])).toBeNull();
        expect(await getSharedCacheValue(pageOverlayKeyFor(['11155111:0xabc:999']))).toBeNull();
    });
});
