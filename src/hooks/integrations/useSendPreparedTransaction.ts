/**
 * Datei: src/hooks/integrations/useSendPreparedTransaction.ts
 *
 * Zweck: Sendet eine Transaktion, die der Server vorbereitet hat (1inch-Swap,
 * 1inch-Freigabe des Quell-Tokens), mit der Chain, für die sie vorbereitet wurde.
 *
 * Wird aufgerufen von:
 * - `BuyNowModal.tsx` (Detailseite) und `CartPage.tsx` (Warenkorb)
 *
 * Wichtig:
 * Ohne `chainId` vergleicht viem die Chain der Wallet nicht mit der Zielchain.
 * Wechselt die Wallet zwischen Vorbereitung und Senden die Chain, ginge ein Swap
 * mit ETH-Betrag sonst an denselben Router auf der anderen Chain. Mit `chainId`
 * lehnt viem den Aufruf mit `ChainMismatchError` ab.
 */
'use client';

import { useCallback } from 'react';
import { isAddress, isHex } from 'viem';
import { useSendTransaction } from 'wagmi';
import { requireMarketplaceChain } from '@/config/networks';

/** Transaction fields as the 1inch routes return them. */
export interface PreparedTransaction {
    to: string;
    data: string;
    value?: string;
}

export interface UseSendPreparedTransactionResult {
    /** Sends `tx` on `chainId`, the chain it was prepared for; resolves to the hash. */
    sendPreparedTransaction: (tx: PreparedTransaction, chainId: number) => Promise<`0x${string}`>;
    /** Waiting for the wallet signature. */
    isPending: boolean;
}

/**
 * Hook für das Senden vorbereiteter Transaktionen.
 *
 * @returns Sendefunktion und Signatur-Status
 * @throws NetworkUnavailableError (aus der Sendefunktion) für eine Chain ohne Marktplatz,
 *         auch für Mainnet, solange dort nur der Platzhalter steht
 */
export function useSendPreparedTransaction(): UseSendPreparedTransactionResult {
    const { sendTransactionAsync, isPending } = useSendTransaction();

    const sendPreparedTransaction = useCallback(
        async (tx: PreparedTransaction, chainId: number): Promise<`0x${string}`> => {
            const preparedChainId = requireMarketplaceChain(chainId);

            if (!isAddress(tx.to, { strict: false })) {
                throw new Error('Invalid target address in prepared transaction');
            }
            if (!isHex(tx.data) || tx.data.length <= 2) {
                throw new Error('Invalid transaction data in prepared transaction');
            }

            return sendTransactionAsync({
                to: tx.to,
                data: tx.data,
                value: BigInt(tx.value || '0'),
                chainId: preparedChainId,
            });
        },
        [sendTransactionAsync]
    );

    return { sendPreparedTransaction, isPending };
}
