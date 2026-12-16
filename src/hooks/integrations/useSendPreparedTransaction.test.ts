/**
 * Datei: src/hooks/integrations/useSendPreparedTransaction.test.ts
 *
 * Zweck: Belegt, dass vorbereitete 1inch-Transaktionen (Swap und Freigabe des
 * Quell-Tokens) nur mit der Chain gesendet werden, für die sie vorbereitet
 * wurden (Vertrag `state/tasks/fix-swap-freigaben-falsche-chain.md`).
 *
 * Wird aufgerufen von:
 * - Vitest (`npm run test:run`)
 *
 * Wichtig:
 * Wechselt die Wallet zwischen Vorbereitung und Senden die Chain, ginge ein
 * Swap mit ETH-Betrag sonst an denselben Router auf der anderen Chain.
 */

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSendPreparedTransaction } from '@/hooks/integrations/useSendPreparedTransaction';

const SEPOLIA = 11155111;
const MAINNET = 1;
const UNKNOWN_CHAIN = 56;
const ROUTER = '0x111111125421cA6dc452d289314280a0f8842A65';

const wallet = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('wagmi', () => ({
    useSendTransaction: () => ({ sendTransactionAsync: wallet.send, isPending: false }),
}));

const send = () => renderHook(() => useSendPreparedTransaction()).result.current.sendPreparedTransaction;

describe('useSendPreparedTransaction', () => {
    beforeEach(() => {
        wallet.send.mockReset().mockResolvedValue('0xhash');
    });

    it('sendet mit der Chain der Vorbereitung', async () => {
        await send()({ to: ROUTER, data: '0x1234', value: '10' }, SEPOLIA);

        expect(wallet.send).toHaveBeenCalledWith({ to: ROUTER, data: '0x1234', value: BigInt(10), chainId: SEPOLIA });
    });

    it.each([
        ['einer unbekannten Chain', UNKNOWN_CHAIN],
        ['Mainnet (nur Platzhalter-Marktplatz)', MAINNET],
    ])('sendet auf %s nichts', async (_name, chainId) => {
        await expect(send()({ to: ROUTER, data: '0x1234', value: '10' }, chainId)).rejects.toMatchObject({
            name: 'NetworkUnavailableError',
        });
        expect(wallet.send).not.toHaveBeenCalled();
    });

    it.each([
        ['ungültige Zieladresse', { to: '0x1234', data: '0x1234', value: '0' }],
        ['ungültige Daten', { to: ROUTER, data: 'swap', value: '0' }],
    ])('lehnt %s ab', async (_name, tx) => {
        await expect(send()(tx, SEPOLIA)).rejects.toThrow();
        expect(wallet.send).not.toHaveBeenCalled();
    });
});
