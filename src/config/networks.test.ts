/**
 * Schutz gegen Marktplatz-Transaktionen auf der falschen Chain
 * (Vertrag `state/tasks/fix-kaufpfad-falsche-chain.md`).
 */

import { describe, expect, it } from 'vitest';
import {
    MARKETPLACE_UNAVAILABLE_MESSAGE,
    MarketplaceUnavailableError,
    NetworkUnavailableError,
    isNetworkGuardError,
    requireMarketplaceAddress,
    requireMarketplaceChain,
} from '@/config/networks';

const MAINNET = 1;
const POLYGON = 137;
const SEPOLIA = 11155111;

describe('requireMarketplaceAddress', () => {
    it('liefert auf Sepolia die Marktplatz-Adresse', () => {
        expect(requireMarketplaceAddress(SEPOLIA)).toBe('0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC');
    });

    it.each([
        ['Mainnet: nur Nulladresse als Platzhalter', MAINNET],
        ['Polygon: kein Eintrag', POLYGON],
    ])('wirft auf %s', (_name, chainId) => {
        expect(() => requireMarketplaceAddress(chainId)).toThrow(MarketplaceUnavailableError);
        expect(() => requireMarketplaceAddress(chainId)).toThrow(MARKETPLACE_UNAVAILABLE_MESSAGE);
    });
});

describe('requireMarketplaceChain', () => {
    it('lässt Sepolia zu', () => {
        expect(requireMarketplaceChain(SEPOLIA)).toBe(SEPOLIA);
    });

    it.each([
        ['Mainnet: nur Nulladresse als Platzhalter', MAINNET],
        ['Polygon: kein Eintrag', POLYGON],
    ])('wirft auf %s einen Netzwerkfehler', (_name, chainId) => {
        expect(() => requireMarketplaceChain(chainId)).toThrow(NetworkUnavailableError);
    });
});

describe('isNetworkGuardError', () => {
    it('erkennt beide Schutzfehler, aber keine anderen', () => {
        expect(isNetworkGuardError(new NetworkUnavailableError(MAINNET, 'WETH'))).toBe(true);
        expect(isNetworkGuardError(new MarketplaceUnavailableError(MAINNET))).toBe(true);
        expect(isNetworkGuardError(new Error('User rejected the request'))).toBe(false);
    });
});
