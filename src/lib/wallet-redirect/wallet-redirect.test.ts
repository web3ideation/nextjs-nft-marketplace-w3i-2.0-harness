import { describe, expect, it } from 'vitest';

import { buildWalletRedirectUrl, isWalletPagePath, normalizeWalletUrl } from './index';

describe('wallet redirect', () => {
  it('normalizes the configured wallet URL to its origin', () => {
    expect(normalizeWalletUrl('https://wallet.ideationmarket.com/')).toBe('https://wallet.ideationmarket.com');
    expect(normalizeWalletUrl('')).toBeUndefined();
    expect(normalizeWalletUrl(undefined)).toBeUndefined();
    expect(normalizeWalletUrl('javascript:alert(1)')).toBeUndefined();
  });

  it('only matches the wallet page, not the wallet API or similar paths', () => {
    expect(isWalletPagePath('/wallet')).toBe(true);
    expect(isWalletPagePath('/wallet/anything')).toBe(true);
    expect(isWalletPagePath('/api/wallet/nfts')).toBe(false);
    expect(isWalletPagePath('/wallets')).toBe(false);
  });

  it('builds a redirect only when a wallet URL is configured', () => {
    expect(buildWalletRedirectUrl('https://wallet.ideationmarket.com', '/wallet')).toBe('https://wallet.ideationmarket.com/');
    expect(buildWalletRedirectUrl(undefined, '/wallet')).toBeUndefined();
    expect(buildWalletRedirectUrl('https://wallet.ideationmarket.com', '/marketplace')).toBeUndefined();
  });
});
