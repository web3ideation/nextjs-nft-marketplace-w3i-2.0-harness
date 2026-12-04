/**
 * Datei: src/lib/nft-data-platform/errors.test.ts
 *
 * Zweck: Belegt die Übersetzung von `409 collection_disabled` (A4c-1).
 *
 * Wichtig:
 * - Der Registrierungsabgleich entscheidet an dieser Klasse, ob er es später
 *   erneut versucht. Fiele der Fall in die allgemeine PlatformResponseError,
 *   könnte er ihn nicht von einem anderen 4xx unterscheiden.
 * - Die Klasse erbt von PlatformResponseError. Der letzte Test hält fest, dass
 *   `translatePlatformError` dadurch unverändert antwortet.
 */

import { describe, expect, it } from 'vitest';

import {
    COLLECTION_DISABLED_CODE,
    normalizePlatformFailure,
    PlatformCollectionDisabledError,
    PlatformReplayError,
    PlatformResponseError,
} from '@/lib/nft-data-platform/errors';
import { PLATFORM_RESPONSE_CODES, translatePlatformError } from '@/lib/nft-data-platform/view-state';

describe('normalizePlatformFailure — 409 collection_disabled', () => {
    it('ergibt eine eigene Klasse, nicht wiederholbar', () => {
        const error = normalizePlatformFailure(409, {
            ok: false,
            error: COLLECTION_DISABLED_CODE,
            message: 'This collection is disabled and is not being indexed.',
        });

        expect(error).toBeInstanceOf(PlatformCollectionDisabledError);
        expect(error).toBeInstanceOf(PlatformResponseError);
        expect(error.httpStatus).toBe(409);
        expect(error.platformCode).toBe('collection_disabled');
        expect(error.retryable).toBe(false);
    });

    it('lässt 409 replayed_request bei seiner Klasse', () => {
        expect(normalizePlatformFailure(409, { ok: false, error: 'replayed_request' })).toBeInstanceOf(
            PlatformReplayError
        );
    });

    it('macht aus einem anderen 409 keine Abschaltung', () => {
        const error = normalizePlatformFailure(409, { ok: false, error: 'something_else' });

        expect(error).toBeInstanceOf(PlatformResponseError);
        expect(error).not.toBeInstanceOf(PlatformCollectionDisabledError);
    });

    it('ändert die Antwort von translatePlatformError nicht', () => {
        const error = normalizePlatformFailure(409, { ok: false, error: COLLECTION_DISABLED_CODE });

        expect(translatePlatformError(error).code).toBe(PLATFORM_RESPONSE_CODES.responseInvalid);
    });
});
