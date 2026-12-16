/**
 * Datei: src/hooks/nfts/useNFTApproval.test.ts
 *
 * Zweck: Belegt, dass die NFT-Freigaben an den Marktplatz die Chain mitgeben
 * und auf einer Chain ohne Marktplatz nichts an die Wallet geben
 * (Vertrag `state/tasks/fix-swap-freigaben-falsche-chain.md`).
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`)
 *
 * Wichtig:
 * Eine Freigabe an eine Adresse auf der falschen Chain ist nicht umkehrbar:
 * dort kann die Adresse jemand anderem gehören.
 */

import { renderHook } from '@testing-library/react';
import { zeroAddress } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketplaceUnavailableError } from '@/config/networks';
import { useNFTApproval } from '@/hooks/nfts/useNFTApproval';

const SEPOLIA = 11155111;
const MAINNET = 1;
const MARKETPLACE = '0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC';
const NFT = '0x41655AE49482de69eEC8F6875c34A8Ada01965e2';

const wallet = vi.hoisted(() => ({ chainId: 11155111, write: vi.fn() }));

vi.mock('wagmi', () => ({
    useAccount: () => ({ address: '0x95AafBE5192DDc81883595bB92A2608d965AfbEC' }),
    useChainId: () => wallet.chainId,
    useReadContract: () => ({ data: undefined, refetch: vi.fn() }),
    useWaitForTransactionReceipt: () => ({ isLoading: false, isSuccess: false }),
    useWriteContract: () => ({
        writeContract: wallet.write,
        writeContractAsync: wallet.write,
        data: undefined,
        isPending: false,
    }),
}));

const approval = (tokenStandard: 'ERC721' | 'ERC1155', marketplaceAddress: `0x${string}`) =>
    renderHook(() => useNFTApproval({ nftContractAddress: NFT, tokenId: '1', marketplaceAddress, tokenStandard }))
        .result.current;

const writes: Array<[string, (marketplace: `0x${string}`) => Promise<void>]> = [
    ['approveSingle ERC721 (approve)', (m) => approval('ERC721', m).approveSingle()],
    ['approveSingle ERC1155 (setApprovalForAll)', (m) => approval('ERC1155', m).approveSingle()],
    ['approveAll (setApprovalForAll)', (m) => approval('ERC721', m).approveAll()],
];

describe('NFT-Freigaben', () => {
    beforeEach(() => {
        wallet.write.mockReset().mockResolvedValue('0xhash');
    });

    it.each(writes)('%s gibt auf Sepolia die chainId mit', async (_name, write) => {
        wallet.chainId = SEPOLIA;

        await write(MARKETPLACE);

        expect(wallet.write).toHaveBeenCalledTimes(1);
        expect(wallet.write).toHaveBeenCalledWith(
            expect.objectContaining({ address: NFT, chainId: SEPOLIA, args: expect.arrayContaining([MARKETPLACE]) })
        );
    });

    it.each(writes)('%s gibt auf Mainnet keine Freigabe an den Platzhalter', async (_name, write) => {
        wallet.chainId = MAINNET;

        await expect(write(zeroAddress)).rejects.toBeInstanceOf(MarketplaceUnavailableError);
        expect(wallet.write).not.toHaveBeenCalled();
    });
});
