/**
 * Startet anvil als Fork von Sepolia (Vertrag 1, Schritt 2), stellt das
 * Listing für den Kaufpfad-Test her (O1 der Spec: Holder einer whitelisted
 * Collection per Impersonation) und meldet sich erst über stdout bereit,
 * wenn beides steht — nicht schon, wenn anvil nur den Port öffnet.
 *
 * Läuft als `webServer`-Eintrag in `playwright.config.ts` (Befehl, kein
 * Modul-Import), siehe dort `wait.stdout`.
 */

import { spawn, type ChildProcess } from 'child_process';
import { writeFileSync } from 'fs';
import { encodeFunctionData } from 'viem';
import {
  ANVIL_HOST,
  ANVIL_PORT,
  ANVIL_RPC_URL,
  BUYER_ADDRESS,
  COLLECTION_ADDRESS,
  DIAMOND_ADDRESS,
  FIXTURE_STATE_PATH,
  FORK_BLOCK_NUMBER,
  LISTING_PRICE_WEI,
  READY_MARKER,
  SELLER_ADDRESS,
  TOKEN_ID,
  UPSTREAM_RPC_URL,
  ZERO_ADDRESS,
  type FixtureState,
} from './fork-config';
import { rpcCall, waitForAnvil } from './anvil-rpc';

const SET_APPROVAL_FOR_ALL_ABI = [
  {
    type: 'function',
    name: 'setApprovalForAll',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'approved', type: 'bool' },
    ],
    outputs: [],
  },
] as const;

const CREATE_LISTING_ABI = [
  {
    type: 'function',
    name: 'createListing',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'tokenAddress', type: 'address' },
      { name: 'tokenId', type: 'uint256' },
      { name: 'erc1155Holder', type: 'address' },
      { name: 'price', type: 'uint256' },
      { name: 'currency', type: 'address' },
      { name: 'desiredTokenAddress', type: 'address' },
      { name: 'desiredTokenId', type: 'uint256' },
      { name: 'desiredErc1155Quantity', type: 'uint256' },
      { name: 'erc1155Quantity', type: 'uint256' },
      { name: 'buyerWhitelistEnabled', type: 'bool' },
      { name: 'partialBuyEnabled', type: 'bool' },
      { name: 'allowedBuyers', type: 'address[]' },
    ],
    outputs: [],
  },
] as const;

interface TransactionReceipt {
  status: string;
  logs: Array<{ address: string; topics: string[] }>;
}

async function sendImpersonated(from: string, to: string, data: string): Promise<string> {
  const hash = await rpcCall<string>(ANVIL_RPC_URL, 'eth_sendTransaction', [
    { from, to, data },
  ]);
  const receipt = await waitForReceipt(hash);
  if (receipt.status !== '0x1') {
    throw new Error(`Transaction ${hash} reverted: ${JSON.stringify(receipt)}`);
  }
  return hash;
}

async function waitForReceipt(hash: string, timeoutMs = 15_000): Promise<TransactionReceipt> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = await rpcCall<TransactionReceipt | null>(ANVIL_RPC_URL, 'eth_getTransactionReceipt', [hash]);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No receipt for ${hash} within ${timeoutMs}ms`);
}

function startAnvil(): ChildProcess {
  const args = [
    '--fork-url', UPSTREAM_RPC_URL,
    '--fork-block-number', String(FORK_BLOCK_NUMBER),
    '--host', ANVIL_HOST,
    '--port', String(ANVIL_PORT),
    '--fund-accounts', `${BUYER_ADDRESS}:100`,
  ];

  const child = spawn('anvil', args, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => process.stdout.write(`[anvil] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[anvil] ${chunk}`));
  return child;
}

async function buildFixture(): Promise<FixtureState> {
  await waitForAnvil(ANVIL_RPC_URL, 30_000);

  await rpcCall(ANVIL_RPC_URL, 'anvil_impersonateAccount', [SELLER_ADDRESS]);

  await sendImpersonated(
    SELLER_ADDRESS,
    COLLECTION_ADDRESS,
    encodeFunctionData({
      abi: SET_APPROVAL_FOR_ALL_ABI,
      functionName: 'setApprovalForAll',
      args: [DIAMOND_ADDRESS, true],
    }),
  );

  const createListingHash = await rpcCall<string>(ANVIL_RPC_URL, 'eth_sendTransaction', [
    {
      from: SELLER_ADDRESS,
      to: DIAMOND_ADDRESS,
      data: encodeFunctionData({
        abi: CREATE_LISTING_ABI,
        functionName: 'createListing',
        args: [
          COLLECTION_ADDRESS,
          BigInt(TOKEN_ID),
          ZERO_ADDRESS,
          BigInt(LISTING_PRICE_WEI),
          ZERO_ADDRESS,
          ZERO_ADDRESS,
          BigInt(0),
          BigInt(0),
          BigInt(0),
          false,
          false,
          [],
        ],
      }),
    },
  ]);
  const receipt = await waitForReceipt(createListingHash);
  if (receipt.status !== '0x1') {
    throw new Error(`createListing reverted: ${JSON.stringify(receipt)}`);
  }

  // ListingCreated(uint128 indexed listingId, address indexed tokenAddress, uint256 indexed tokenId, ...)
  const listingCreatedLog = receipt.logs.find(
    (log) => log.address.toLowerCase() === DIAMOND_ADDRESS.toLowerCase(),
  );
  if (!listingCreatedLog) {
    throw new Error('createListing succeeded but no event from the diamond was found');
  }
  const listingIdTopic = listingCreatedLog.topics[1];
  if (!listingIdTopic) {
    throw new Error('ListingCreated event has no indexed listingId topic');
  }
  const listingId = BigInt(listingIdTopic).toString();

  await rpcCall(ANVIL_RPC_URL, 'anvil_stopImpersonatingAccount', [SELLER_ADDRESS]);

  // Der Käufer ist kein anvil-Standardkonto, `--fund-accounts` gibt ihm nur
  // Guthaben. Ohne Impersonation lehnt anvil sein `eth_sendTransaction` mit
  // "No Signer available" ab. Bleibt für den ganzen Lauf aktiv.
  await rpcCall(ANVIL_RPC_URL, 'anvil_impersonateAccount', [BUYER_ADDRESS]);

  const snapshotId = await rpcCall<string>(ANVIL_RPC_URL, 'evm_snapshot');

  return { listingId, snapshotId };
}

async function main(): Promise<void> {
  const anvil = startAnvil();

  let exiting = false;
  const shutdown = () => {
    if (exiting) return;
    exiting = true;
    anvil.kill();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  anvil.on('exit', (code) => {
    if (!exiting) {
      console.error(`[anvil-fixture] anvil exited early (code ${code})`);
      process.exit(code ?? 1);
    }
  });

  const state = await buildFixture();
  writeFileSync(FIXTURE_STATE_PATH, JSON.stringify(state), 'utf-8');

  console.log(`[anvil-fixture] listingId=${state.listingId} snapshotId=${state.snapshotId}`);
  console.log(READY_MARKER);
}

main().catch((error) => {
  console.error('[anvil-fixture] setup failed:', error);
  process.exit(1);
});
