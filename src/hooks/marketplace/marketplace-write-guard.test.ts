/**
 * Jeder Marktplatz-Schreibaufruf: auf einer Chain ohne Marktplatz wird nichts an
 * die Wallet gegeben, auf Sepolia geht die chainId mit. Ohne chainId vergleicht
 * viem die Chain der Wallet nicht und sendet auf der falschen.
 */

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketplaceUnavailableError } from '@/config/networks';
import { useBuyerWhitelist } from '@/hooks/marketplace/useBuyerWhitelist';
import { useMarketplaceAdmin } from '@/hooks/marketplace/useMarketplaceAdmin';
import { useMarketplaceListing } from '@/hooks/marketplace/useMarketplaceListing';
import { useMarketplacePurchase } from '@/hooks/marketplace/useMarketplacePurchase';

const SEPOLIA = 11155111;
const MARKETPLACE = '0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC';
const ACCOUNT = '0x95AafBE5192DDc81883595bB92A2608d965AfbEC';

const wallet = vi.hoisted(() => ({ chainId: 1, write: vi.fn() }));

vi.mock('wagmi', () => ({
    useAccount: () => ({ address: undefined }),
    useChainId: () => wallet.chainId,
    usePublicClient: () => undefined,
    useWaitForTransactionReceipt: () => ({ isLoading: false, isSuccess: false, error: null, isError: false }),
    useWriteContract: () => ({ writeContract: wallet.write, writeContractAsync: wallet.write, error: null }),
}));

vi.mock('@/contexts/notifications', () => ({
    useNotifications: () => ({ loading: () => 'id', success: vi.fn(), error: vi.fn(), clearAll: vi.fn() }),
}));

const purchase = () => renderHook(() => useMarketplacePurchase()).result.current;
const listing = () => renderHook(() => useMarketplaceListing(MARKETPLACE)).result.current;
const whitelist = () => renderHook(() => useBuyerWhitelist()).result.current;
const admin = () => renderHook(() => useMarketplaceAdmin(MARKETPLACE)).result.current;

const writes: Array<[string, () => Promise<unknown>]> = [
    ['purchaseListing', () => purchase().purchaseListing({ listingId: '1', expectedPrice: '0.01' })],
    ['createListing', () => listing().createListing({ tokenAddress: ACCOUNT, tokenId: '1', price: '0.01' })],
    ['updateListing', () => listing().updateListing({ listingId: '1', newPrice: '0.01' })],
    ['cancelListing', () => listing().cancelListing('1')],
    ['addBuyers', () => whitelist().addBuyers('1', [ACCOUNT])],
    ['removeBuyers', () => whitelist().removeBuyers('1', [ACCOUNT])],
    ['setInnovationFee', () => admin().setInnovationFee(100)],
    ['addWhitelistedCollection', () => admin().addWhitelistedCollection(ACCOUNT)],
    ['removeWhitelistedCollection', () => admin().removeWhitelistedCollection(ACCOUNT)],
    ['batchAddWhitelistedCollections', () => admin().batchAddWhitelistedCollections([ACCOUNT])],
    ['batchRemoveWhitelistedCollections', () => admin().batchRemoveWhitelistedCollections([ACCOUNT])],
    ['cleanListing', () => admin().cleanListing('1')],
    ['addBuyerWhitelistAddresses', () => admin().addBuyerWhitelistAddresses('1', [ACCOUNT])],
    ['removeBuyerWhitelistAddresses', () => admin().removeBuyerWhitelistAddresses('1', [ACCOUNT])],
];

describe('Marktplatz-Schreibaufrufe', () => {
    beforeEach(() => {
        wallet.write.mockReset().mockResolvedValue('0xhash');
    });

    it.each(writes)('%s sendet auf Mainnet nichts', async (_name, write) => {
        wallet.chainId = 1;

        await expect(write()).rejects.toBeInstanceOf(MarketplaceUnavailableError);
        expect(wallet.write).not.toHaveBeenCalled();
    });

    it.each(writes)('%s gibt auf Sepolia Adresse und chainId mit', async (_name, write) => {
        wallet.chainId = SEPOLIA;

        await write();

        expect(wallet.write).toHaveBeenCalledTimes(1);
        expect(wallet.write).toHaveBeenCalledWith(expect.objectContaining({ address: MARKETPLACE, chainId: SEPOLIA }));
    });
});
