/**
 * Feste Eckdaten des Sepolia-Forks für die Kaufpfad-Suite (Vertrag 1,
 * `state/tasks/e2e-kaufpfad-1-pruefstand.md`).
 *
 * Block, Collection, Token und Halter sind am 07.12.2026 gegen den echten
 * Sepolia-RPC verifiziert (cast call, siehe Kurzbericht im Handoff-Chat):
 * - `getWhitelistedCollections()` liefert u.a. die Collection unten.
 * - `tokenByIndex`/`ownerOf` zeigen den Halter für diesen Token.
 * - `getActiveListingIdByERC721` ist an diesem Block 0 (kein Listing) für
 *   diesen Token — Voraussetzung, um ihn frisch zu listen (O1 der Spec).
 * - Der Käufer ist eine frisch erzeugte, nie benutzte Adresse (kein Code,
 *   Nonce 0 auf Sepolia) — die bekannten Anvil/Hardhat-Testadressen tragen
 *   auf dem echten Sepolia inzwischen EIP-7702-Delegationen auf Multicall3
 *   und lassen `purchaseListing` mit `ERC721InvalidReceiver` scheitern.
 */

import { tmpdir } from 'os';
import { join } from 'path';

export const UPSTREAM_RPC_URL =
  process.env.E2E_FORK_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';

export const CHAIN_ID = 11_155_111;
export const CHAIN_ID_HEX = '0xaa36a7';

export const FORK_BLOCK_NUMBER = 12_289_367;

export const ANVIL_PORT = 8646;
export const ANVIL_HOST = '127.0.0.1';
export const ANVIL_RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;
export const ANVIL_WS_URL = `ws://${ANVIL_HOST}:${ANVIL_PORT}`;

export const WEB_PORT = 3100;
export const WEB_BASE_URL = `http://127.0.0.1:${WEB_PORT}`;

export const DIAMOND_ADDRESS = '0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC';
export const COLLECTION_ADDRESS = '0xFdBC878ad5560de5F205A0C428d983D992c7406a';
export const TOKEN_ID = '761';

export const SELLER_ADDRESS = '0x91fD1A466bD34Db405Bd127Aa7De5F8BcC0b8a34';
export const BUYER_ADDRESS = '0x95AafBE5192DDc81883595bB92A2608d965AfbEC';

export const LISTING_PRICE_WEI = '10000000000000000'; // 0.01 ETH
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export const READY_MARKER = 'KAUFPFAD_READY';

export const FIXTURE_STATE_PATH = join(tmpdir(), 'kaufpfad-fixture-state.json');

export interface FixtureState {
  listingId: string;
  snapshotId: string;
}
