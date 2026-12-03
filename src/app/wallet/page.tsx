import type { Route } from 'next';
import { redirect } from 'next/navigation';

import { buildWalletRedirectUrl, normalizeWalletUrl } from '@/lib/wallet-redirect';

import WalletPageClient from './WalletPageClient';

// Force dynamic rendering: prevents SSG issues and reads WALLET_URL at request time.
export const dynamic = 'force-dynamic';

export default function WalletPage() {
    // Optional hand-off to the standalone Ideationwallet app (see src/lib/wallet-redirect).
    const walletRedirectUrl = buildWalletRedirectUrl(normalizeWalletUrl(process.env.WALLET_URL), '/wallet');
    if (walletRedirectUrl) {
        // External URL: typed routes only know internal paths, so cast explicitly.
        redirect(walletRedirectUrl as Route);
    }

    return <WalletPageClient />;
}
