/**
 * MongoDB Index Setup
 * 
 * Creates all necessary indexes for optimal performance and data integrity
 * Run on server startup
 */

import { getDatabase } from '@/lib/mongodb';
import { devLog } from '@/utils';

export async function setupMongoDBIndexes() {
    try {
        devLog.info('🔧 [MongoDB] Setting up indexes...');
        const db = await getDatabase();

        // ============================================
        // nft_metadata collection
        // ============================================
        const nftMetadata = db.collection('nft_metadata');

        // CRITICAL: Unique compound index to prevent duplicate NFTs
        await nftMetadata.createIndex(
            { contractAddress: 1, tokenId: 1 },
            { 
                unique: true, 
                name: 'unique_nft',
                background: true 
            }
        );
        devLog.info('  ✅ nft_metadata: unique_nft index');

        // Query indexes
        await nftMetadata.createIndex(
            { 'blockchain.owner': 1 },
            { name: 'owner_lookup', background: true }
        );
        devLog.info('  ✅ nft_metadata: owner_lookup index');

        await nftMetadata.createIndex(
            { currentOwner: 1 },
            { name: 'current_owner_lookup', background: true }
        );
        devLog.info('  ✅ nft_metadata: current_owner_lookup index');

        await nftMetadata.createIndex(
            { 'ownershipBalances.$**': 1 },
            { name: 'ownership_balances_wildcard', background: true, sparse: true }
        );
        devLog.info('  ✅ nft_metadata: ownership_balances_wildcard index');

        await nftMetadata.createIndex(
            { isListed: 1 },
            { name: 'is_listed', background: true }
        );
        devLog.info('  ✅ nft_metadata: is_listed index');

        await nftMetadata.createIndex(
            { 'blockchain.lastSyncedAt': 1 },
            { name: 'last_synced', background: true }
        );
        devLog.info('  ✅ nft_metadata: last_synced index');

        // ============================================
        // marketplace_items collection
        // ============================================
        const marketplaceItems = db.collection('marketplace_items');

        // Unique compound index for listings
        await marketplaceItems.createIndex(
            { contractAddress: 1, tokenId: 1, listingId: 1 },
            { 
                unique: true, 
                name: 'unique_listing',
                background: true 
            }
        );
        devLog.info('  ✅ marketplace_items: unique_listing index');

        // Query indexes
        await marketplaceItems.createIndex(
            { isListed: 1, active: 1 },
            { name: 'active_listings', background: true }
        );
        devLog.info('  ✅ marketplace_items: active_listings index');

        await marketplaceItems.createIndex(
            { seller: 1 },
            { name: 'seller_lookup', background: true }
        );
        devLog.info('  ✅ marketplace_items: seller_lookup index');

        await marketplaceItems.createIndex(
            { chainId: 1 },
            { name: 'chain_id', background: true }
        );
        devLog.info('  ✅ marketplace_items: chain_id index');

        // Hot-path index for default marketplace query (isListed + listingId existence)
        await marketplaceItems.createIndex(
            { isListed: 1, listingId: 1, createdAt: -1 },
            { name: 'listed_hotpath', background: true }
        );
        devLog.info('  ✅ marketplace_items: listed_hotpath index');

        // Optional filter acceleration for common seller/token standard use-cases
        await marketplaceItems.createIndex(
            { isListed: 1, seller: 1, tokenStandard: 1 },
            { name: 'listed_seller_standard', background: true }
        );
        devLog.info('  ✅ marketplace_items: listed_seller_standard index');

        // Contract filter fallback fields used in OR queries
        await marketplaceItems.createIndex(
            { nftAddress: 1 },
            { name: 'nft_address_lookup', background: true }
        );
        devLog.info('  ✅ marketplace_items: nft_address_lookup index');

        await marketplaceItems.createIndex(
            { tokenAddress: 1 },
            { name: 'token_address_lookup', background: true }
        );
        devLog.info('  ✅ marketplace_items: token_address_lookup index');

        // ============================================
        // nft_stats collection
        // ============================================
        const nftStats = db.collection('nft_stats');

        // Unique compound index for stats
        await nftStats.createIndex(
            { contractAddress: 1, tokenId: 1 },
            { 
                unique: true, 
                name: 'unique_nft_stats',
                background: true 
            }
        );
        devLog.info('  ✅ nft_stats: unique_nft_stats index');

        // Sorting indexes
        await nftStats.createIndex(
            { viewCount: -1 },
            { name: 'view_count_desc', background: true }
        );
        devLog.info('  ✅ nft_stats: view_count_desc index');

        await nftStats.createIndex(
            { likeCount: -1 },
            { name: 'like_count_desc', background: true }
        );
        devLog.info('  ✅ nft_stats: like_count_desc index');

        await nftStats.createIndex(
            { averageRating: -1 },
            { name: 'rating_desc', background: true }
        );
        devLog.info('  ✅ nft_stats: rating_desc index');

        // ============================================
        // admin_nft_insights collection
        // ============================================
        const insights = db.collection('admin_nft_insights');

        // Index for collection-wide and item-specific lookups
        await insights.createIndex(
            { contractAddress: 1, tokenId: 1 },
            { name: 'insights_lookup', background: true }
        );
        devLog.info('  ✅ admin_nft_insights: insights_lookup index');

        await insights.createIndex(
            { category: 1 },
            { name: 'category_filter', background: true }
        );
        devLog.info('  ✅ admin_nft_insights: category_filter index');

        await insights.createIndex(
            { rarity: 1 },
            { name: 'rarity_filter', background: true }
        );
        devLog.info('  ✅ admin_nft_insights: rarity_filter index');

        // ============================================
        // platform_collection_registrations (ADR 0003, A4c-1)
        // ============================================
        // Eindeutig: ein Dokument je Collection und Chain. Ohne den Index könnten
        // zwei gleichzeitige Upserts (Worker-Takt und Admin-Knopf aus A4c-2) zwei
        // Dokumente anlegen, und die Lease in `claim` schützte dann nichts mehr.
        const platformRegistrations = db.collection('platform_collection_registrations');

        await platformRegistrations.createIndex(
            { chainId: 1, contractAddress: 1 },
            { unique: true, name: 'unique_platform_registration', background: true }
        );
        devLog.info('  ✅ platform_collection_registrations: unique_platform_registration index');

        devLog.info('✅ [MongoDB] All indexes created successfully');

    } catch (error: any) {
        // Index already exists errors are OK
        if (error.code === 85 || error.message?.includes('already exists')) {
            devLog.info('  ℹ️  Some indexes already exist (this is OK)');
        } else {
            devLog.error('❌ [MongoDB] Index creation failed:', error);
            throw error;
        }
    }
}
