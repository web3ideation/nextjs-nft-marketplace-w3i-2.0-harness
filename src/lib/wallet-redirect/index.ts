/**
 * Optional hand-off of the marketplace `/wallet` area to the standalone Ideationwallet app.
 *
 * When WALLET_URL (server env, e.g. https://wallet.ideationmarket.com) is set, requests to
 * `/wallet` and `/wallet/...` are redirected there. Without it, the built-in wallet page stays active.
 * The wallet NFT API (`/api/wallet/...`) is NOT affected – the sell flow still uses it.
 */

export function normalizeWalletUrl(value: string | undefined | null): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return undefined;
    }

    return url.origin;
  } catch {
    return undefined;
  }
}

export function isWalletPagePath(pathname: string): boolean {
  return pathname === '/wallet' || pathname.startsWith('/wallet/');
}

export function buildWalletRedirectUrl(walletUrl: string | undefined, pathname: string): string | undefined {
  if (!walletUrl || !isWalletPagePath(pathname)) {
    return undefined;
  }

  return `${walletUrl}/`;
}
