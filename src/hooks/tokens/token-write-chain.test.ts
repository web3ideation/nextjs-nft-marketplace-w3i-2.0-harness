/**
 * Datei: src/hooks/tokens/token-write-chain.test.ts
 *
 * Zweck: Belegt, dass Wrap, Unwrap und Token-Freigaben aus `useWETH` und
 * `useERC20` die Chain mitgeben, für die sie gedacht sind, und auf einer Chain
 * ohne Zieladresse nichts an die Wallet geben
 * (Vertrag `state/tasks/fix-swap-freigaben-falsche-chain.md`).
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`)
 *
 * Wichtig:
 * Ohne `chainId` vergleicht viem die Chain der Wallet nicht mit der Zielchain
 * und sendet auf der Chain, auf der die Wallet gerade steht.
 */

import { renderHook } from '@testing-library/react';
import { zeroAddress } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketplaceUnavailableError } from '@/config/networks';
import { useERC20 } from '@/hooks/tokens/useERC20';
import { useWETH } from '@/hooks/tokens/useWETH';

const SEPOLIA = 11155111;
const MAINNET = 1;
const UNKNOWN_CHAIN = 56;
const MARKETPLACE = '0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC';
const WETH_SEPOLIA = '0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9';
const USDC_SEPOLIA = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

const wallet = vi.hoisted(() => ({ chainId: 11155111, write: vi.fn() }));

vi.mock('wagmi', () => ({
    useAccount: () => ({ address: '0x95AafBE5192DDc81883595bB92A2608d965AfbEC' }),
    useBalance: () => ({ data: undefined, refetch: vi.fn() }),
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

const weth = () => renderHook(() => useWETH({ marketplaceAddress: MARKETPLACE })).result.current;
const erc20 = (spenderAddress: `0x${string}`) =>
    renderHook(() => useERC20({ tokenAddress: USDC_SEPOLIA, spenderAddress, decimals: 6 })).result.current;

describe('Token-Schreibaufrufe', () => {
    beforeEach(() => {
        wallet.chainId = SEPOLIA;
        wallet.write.mockReset().mockResolvedValue('0xhash');
    });

    it.each([
        ['wrap', () => weth().wrap('0.1'), WETH_SEPOLIA],
        ['unwrap', () => weth().unwrap('0.1'), WETH_SEPOLIA],
        ['WETH approve', () => weth().approve('0.1'), WETH_SEPOLIA],
        ['ERC20 approve', () => erc20(MARKETPLACE).approve('1'), USDC_SEPOLIA],
    ])('%s gibt auf Sepolia die chainId mit', async (_name, write, address) => {
        await write();

        expect(wallet.write).toHaveBeenCalledTimes(1);
        expect(wallet.write).toHaveBeenCalledWith(expect.objectContaining({ address, chainId: SEPOLIA }));
    });

    it.each([
        ['wrap', () => weth().wrap('0.1')],
        ['unwrap', () => weth().unwrap('0.1')],
    ])('%s wirft auf einer Chain ohne WETH-Adresse einen typisierten Fehler', async (_name, write) => {
        wallet.chainId = UNKNOWN_CHAIN;

        await expect(write()).rejects.toMatchObject({ name: 'NetworkUnavailableError' });
        expect(wallet.write).not.toHaveBeenCalled();
    });

    it('WETH approve gibt auf Mainnet keine Freigabe an den Platzhalter', async () => {
        wallet.chainId = MAINNET;

        await expect(weth().approve('0.1')).rejects.toBeInstanceOf(MarketplaceUnavailableError);
        expect(wallet.write).not.toHaveBeenCalled();
    });

    it('ERC20 approve an die Nulladresse wirft einen typisierten Fehler', async () => {
        wallet.chainId = MAINNET;

        await expect(erc20(zeroAddress).approve('1')).rejects.toMatchObject({ name: 'NetworkUnavailableError' });
        expect(wallet.write).not.toHaveBeenCalled();
    });
});
