/**
 * Network Configuration
 * Contract addresses for different blockchain networks
 */

import { isAddress, zeroAddress } from 'viem';

export interface NetworkContracts {
    NftMarketplace: string[];
    MultiSigWallet?: string[];
}

export interface NetworkMapping {
    [chainId: string]: NetworkContracts;
}

export const NETWORK_CONFIG: NetworkMapping = {
    // Hardhat Local Network
    "31337": {
        NftMarketplace: ["0x5FbDB2315678afecb367f032d93F642f64180aa3"],
        MultiSigWallet: []
    },
    // Sepolia Testnet
    "11155111": {
        NftMarketplace: ["0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC"],
        MultiSigWallet: ["0x2180aFbC0156E6fF3156ca57C4dFb0a1AB9152C7"]
    },
    // Ethereum Mainnet (placeholder until deployed)
    "1": {
        NftMarketplace: ["0x0000000000000000000000000000000000000000"],
        MultiSigWallet: ["0x66dcc49c47ebc505a4b560fD14Dc143f0098407f"]
    }
} as const;

/**
 * Get marketplace contract address for a specific chain
 */
export function getMarketplaceAddress(chainId: number | string): string | undefined {
    const contracts = NETWORK_CONFIG[chainId.toString()];
    return contracts?.NftMarketplace[0];
}

export const MARKETPLACE_UNAVAILABLE_MESSAGE =
    'Marketplace not available on this network — switch your wallet to Sepolia';

/** Thrown when a marketplace write is attempted on a chain without a deployed marketplace. */
export class MarketplaceUnavailableError extends Error {
    constructor(public readonly chainId: number) {
        super(MARKETPLACE_UNAVAILABLE_MESSAGE);
        this.name = 'MarketplaceUnavailableError';
    }
}

/**
 * Marketplace address to send a transaction to. Every marketplace write must use
 * this instead of getMarketplaceAddress(), and must also pass the same chainId to
 * wagmi: without it viem does not compare the wallet's chain with the target chain,
 * and the transaction (including its ETH value) goes out on whatever chain the
 * wallet is on.
 *
 * @throws MarketplaceUnavailableError if the chain has no entry or only the
 *         zero-address placeholder.
 */
export function requireMarketplaceAddress(chainId: number): `0x${string}` {
    const address = getMarketplaceAddress(chainId);

    if (!address || !isAddress(address) || address === zeroAddress) {
        throw new MarketplaceUnavailableError(chainId);
    }

    return address;
}

/**
 * Get multisig wallet address for a specific chain
 */
export function getMultisigAddress(chainId: number | string): string | undefined {
    const contracts = NETWORK_CONFIG[chainId.toString()];
    return contracts?.MultiSigWallet?.[0];
}

/**
 * Check if a chain is supported
 */
export function isSupportedChain(chainId: number | string): boolean {
    return chainId.toString() in NETWORK_CONFIG;
}
