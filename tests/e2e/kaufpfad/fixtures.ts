/**
 * Fixture-Antwort für `/api/nft/detail`, nachgebildet aus dem echten
 * Response-Vertrag der Route (`src/app/api/nft/detail/route.ts`), aber mit
 * Werten aus dem Fork-Zustand (Vertrag 1, Scope 4). Nur die für den
 * Kaufpfad nötigen Felder sind befüllt; alles andere bleibt beim
 * Rückfallwert der echten Route.
 */

import {
  BUYER_ADDRESS,
  COLLECTION_ADDRESS,
  LISTING_PRICE_WEI,
  SELLER_ADDRESS,
  TOKEN_ID,
  ZERO_ADDRESS,
} from './fork-config';

export function buildNftDetailFixture(listingId: string): unknown {
  return {
    contractAddress: COLLECTION_ADDRESS.toLowerCase(),
    tokenId: TOKEN_ID,

    metadata: {
      name: 'Kaufpfad Test NFT',
      description: '',
      image: '',
      imageOriginal: null,
      images: {},
      imageMeta: { width: null, height: null, mimeType: null },
      blurDataURL: null,
      attributes: [],
    },

    contract: {
      name: 'People of History - Beethoven',
      symbol: 'POH',
      address: COLLECTION_ADDRESS,
      tokenURI: null,
      totalSupply: null,
      ownerBalance: null,
      ownershipBalances: {},
      holderCount: 1,
      contractType: 'ERC721',
    },

    ownership: {
      tokenStandard: 'ERC721',
      ownerAddress: SELLER_ADDRESS.toLowerCase(),
      ownerBalance: null,
      holderCount: 1,
      totalKnownBalance: 1,
      balances: {},
    },

    blockchain: {
      owner: SELLER_ADDRESS,
      approved: null,
      isApprovedForAll: true,
      lastSyncedAt: new Date().toISOString(),
    },

    approvalStatus: {
      hasTokenApproval: false,
      hasOperatorApproval: true,
      isApprovedForMarketplace: true,
      approvedAddress: null,
      marketplaceAddress: null,
    },

    stats: {
      viewCount: 0,
      likeCount: 0,
      watchlistCount: 0,
      averageRating: 0,
      ratingCount: 0,
    },

    insights: null,

    marketplace: {
      listingId,
      isListed: true,
      active: true,

      price: LISTING_PRICE_WEI,
      priceTotal: LISTING_PRICE_WEI,
      unitPrice: null,

      seller: SELLER_ADDRESS,
      buyer: null,

      desiredContractAddress: ZERO_ADDRESS,
      desiredTokenAddress: ZERO_ADDRESS,
      desiredTokenId: null,
      desiredErc1155Quantity: null,

      tokenStandard: 'ERC721',
      listingType: 'SALE',
      status: 'LISTED',
      currency: ZERO_ADDRESS,

      erc1155QuantityListed: null,
      remainingQuantity: null,

      buyerWhitelistEnabled: false,
      partialBuyEnabled: false,
      feeRate: 1000,

      chainId: 11_155_111,
      createdAt: new Date().toISOString(),
      syncedAt: new Date().toISOString(),
    },

    cached: false,
    loadTime: 0,

    dataSource: 'local-fallback',
    staleWarning: false,
  };
}

/**
 * Antworten der Nutzer-APIs, die nach dem Verbinden der Wallet laden. Formen
 * aus den echten Routen (`src/app/api/auth/session`, `cart`, `user/nfts`,
 * `user/nfts/sync`, `user/interactions`), Inhalt: angemeldeter Käufer ohne
 * Warenkorb, NFTs und Interaktionen.
 *
 * Die Session gilt als vorhanden, weil der Login (`personal_sign`) nicht zum
 * Kaufpfad gehört und eine impersonierte Adresse keinen Schlüssel zum
 * Signieren hat.
 */
export function buildUserApiFixture(method: string, url: URL): unknown {
  switch (`${method} ${url.pathname}`) {
    case 'GET /api/auth/session':
      return url.searchParams.get('scope') === 'user'
        ? {
            isAuthenticated: true,
            scope: 'user',
            jti: 'kaufpfad-session',
            address: BUYER_ADDRESS.toLowerCase(),
            isAdmin: false,
            expiresAt: null,
          }
        : { isAuthenticated: false };
    case 'GET /api/cart':
      return { items: [], updatedAt: null };
    case 'POST /api/cart':
      return { itemCount: 0, updatedAt: new Date().toISOString() };
    case 'GET /api/user/nfts':
      return { nfts: [], total: 0, listed: 0, unlisted: 0, source: 'database', cached: true };
    case 'POST /api/user/nfts/sync':
      return { total: 0, new: 0, updated: 0, transferred: 0, unchanged: 0, errors: [], duration: 0 };
    case 'GET /api/user/interactions':
      return {
        userId: BUYER_ADDRESS.toLowerCase(),
        contractAddress: COLLECTION_ADDRESS.toLowerCase(),
        tokenId: TOKEN_ID,
        isFavorite: false,
        isWatchlisted: false,
        personalNotes: '',
        lastUpdated: new Date().toISOString(),
      };
    default:
      return undefined;
  }
}
