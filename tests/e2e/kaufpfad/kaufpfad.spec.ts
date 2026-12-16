/**
 * Kaufpfad E2E (Vertrag 1, `state/tasks/e2e-kaufpfad-1-pruefstand.md`;
 * Vertrag 2, `state/tasks/e2e-kaufpfad-2-fehlerpfade-ci.md`).
 * V1 und V4 sind Eigenschaften des Laufs selbst (Fork-Fixture, dreimal
 * hintereinander grün) und stehen im Kurzbericht, nicht als eigener Test
 * hier. V2 (streng über `afterEach`), V5 bis V9 unten.
 */

import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import {
  ANVIL_RPC_URL,
  BUYER_ADDRESS,
  CHAIN_ID_HEX,
  COLLECTION_ADDRESS,
  DIAMOND_ADDRESS,
  FIXTURE_STATE_PATH,
  SELLER_ADDRESS,
  TOKEN_ID,
  type FixtureState,
} from './fork-config';
import { rpcCall, sendImpersonated } from './anvil-rpc';
import { buildTestWalletInitScript, type SentTransaction, type TestWalletControls } from './test-provider';
import { installNetworkBoundary, type NetworkBoundaryCalls } from './network-boundary';
import { buildNftDetailFixture } from './fixtures';
import { encodeFunctionData, decodeFunctionResult } from 'viem';

const OWNER_OF_ABI = [
  {
    type: 'function',
    name: 'ownerOf',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ name: '', type: 'address' }],
  },
] as const;

 const CANCEL_LISTING_ABI = [
  {
    type: 'function',
    name: 'cancelListing',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'listingId', type: 'uint128' }],
    outputs: [],
  },
] as const;

const detailUrl = `/nft/${COLLECTION_ADDRESS}/${TOKEN_ID}`;

// Erst beim Lauf gelesen (nicht beim Modul-Import): `playwright test --list`
// lädt diese Datei, ohne den `webServer` (und damit `anvil-fixture.ts`) zu
// starten, die Fixture-Datei existiert dann noch nicht.
let fixtureState: FixtureState;

test.beforeAll(() => {
  fixtureState = JSON.parse(readFileSync(FIXTURE_STATE_PATH, 'utf-8'));
});

async function readOwner(): Promise<string> {
  const data = encodeFunctionData({ abi: OWNER_OF_ABI, functionName: 'ownerOf', args: [BigInt(TOKEN_ID)] });
  const result = await rpcCall<`0x${string}`>(ANVIL_RPC_URL, 'eth_call', [{ to: COLLECTION_ADDRESS, data }, 'latest']);
  return decodeFunctionResult({ abi: OWNER_OF_ABI, functionName: 'ownerOf', data: result });
}

/** Storniert das Fixture-Listing als Verkäufer, direkt auf anvil (nicht über die App). */
async function cancelListingAsSeller(listingId: string): Promise<void> {
  await rpcCall(ANVIL_RPC_URL, 'anvil_impersonateAccount', [SELLER_ADDRESS]);
  try {
    await sendImpersonated(
      ANVIL_RPC_URL,
      SELLER_ADDRESS,
      DIAMOND_ADDRESS,
      encodeFunctionData({ abi: CANCEL_LISTING_ABI, functionName: 'cancelListing', args: [BigInt(listingId)] }),
    );
  } finally {
    await rpcCall(ANVIL_RPC_URL, 'anvil_stopImpersonatingAccount', [SELLER_ADDRESS]);
  }
}

async function readBalance(address: string): Promise<bigint> {
  const hex = await rpcCall<string>(ANVIL_RPC_URL, 'eth_getBalance', [address, 'latest']);
  return BigInt(hex);
}

async function readNonce(address: string): Promise<bigint> {
  const hex = await rpcCall<string>(ANVIL_RPC_URL, 'eth_getTransactionCount', [address, 'latest']);
  return BigInt(hex);
}

let snapshotId: string;
let networkCalls: NetworkBoundaryCalls;

test.beforeEach(async ({ page }) => {
  snapshotId = await rpcCall<string>(ANVIL_RPC_URL, 'evm_snapshot');

  await page.addInitScript({
    content: buildTestWalletInitScript({
      buyerAddress: BUYER_ADDRESS,
      chainIdHex: CHAIN_ID_HEX,
      anvilRpcUrl: ANVIL_RPC_URL,
    }),
  });

  networkCalls = await installNetworkBoundary(page, {
    detailFixture: () => buildNftDetailFixture(fixtureState.listingId),
  });
});

test.afterEach(async () => {
  networkCalls.releaseMarketplaceSync();
  await rpcCall(ANVIL_RPC_URL, 'evm_revert', [snapshotId]);

  // Ein bislang unbekannter /api/**-Aufruf bekommt zwar eine leere
  // Erfolgsantwort (die Seite bleibt bedienbar), soll aber nicht still
  // durchgehen — sonst bemerkt niemand, dass ein neuer Lesepfad entstanden
  // ist, der noch keine geprüfte Fixture hat.
  expect(
    [...networkCalls.unexpectedApiPaths],
    `Unerwartete /api/**-Aufrufe ohne geprüfte Fixture: ${[...networkCalls.unexpectedApiPaths].join(', ')}`,
  ).toEqual([]);

  // V2 streng: Jeder geblockte fremde Host ist ein Befund. Erlaubte Hosts mit
  // Begründung stehen in ALLOWED_FOREIGN_HOSTS (network-boundary.ts).
  expect(
    [...networkCalls.blockedHosts],
    `Anfragen an fremde Hosts außerhalb von ALLOWED_FOREIGN_HOSTS: ${[...networkCalls.blockedHosts].join(', ')}`,
  ).toEqual([]);
});

async function connectWallet(page: import('@playwright/test').Page): Promise<void> {
  await page.getByRole('button', { name: 'Connect Wallet' }).click();
  await page.getByText(/Kaufpfad Test Wallet/i).click();
}

async function readSentTransactions(page: import('@playwright/test').Page): Promise<SentTransaction[]> {
  return page.evaluate(
    () => (window as unknown as { __kaufpfadWallet: TestWalletControls }).__kaufpfadWallet.sentTransactions,
  );
}

test('V2: Anfragen an fremde Hosts scheitern mit einer Meldung, die den Host nennt', async ({ page }) => {
  await page.goto(detailUrl);

  const result = await page.evaluate(async () => {
    const response = await fetch('https://example.com/kaufpfad-boundary-check');
    return { status: response.status, body: await response.text() };
  });

  expect(result.status).toBe(403);
  expect(result.body).toContain('example.com');
  // Die Sperre merkt sich den Host: In jedem anderen Test ließe er `afterEach`
  // scheitern. Hier ist die Anfrage gewollt, deshalb danach entfernt.
  expect([...networkCalls.blockedHosts]).toEqual(['example.com']);
  networkCalls.blockedHosts.delete('example.com');
});

test('V5: Connect Wallet verbindet die Testwallet, Adresse erscheint in der Navigation', async ({ page }) => {
  await page.goto(detailUrl);
  await connectWallet(page);

  await expect(page.getByText('0x95Aa...fbEC')).toBeVisible();
});

test('V6: Buy Now -> Confirm Purchase kauft das Listing, Modal zeigt Erfolg', async ({ page }) => {
  const sellerBalanceBefore = await readBalance(SELLER_ADDRESS);

  await page.goto(detailUrl);
  await connectWallet(page);

  await page.getByRole('button', { name: 'Buy Now' }).click();
  await page.getByRole('button', { name: 'Confirm Purchase' }).click();

  await expect(page.getByRole('dialog', { name: 'Purchase Successful!' })).toBeVisible({ timeout: 30_000 });

  expect((await readOwner()).toLowerCase()).toBe(BUYER_ADDRESS.toLowerCase());
  expect(await readBalance(SELLER_ADDRESS)).toBeGreaterThan(sellerBalanceBefore);
  // Die App ruft beide APIs erst nach dem Erfolgszustand auf (onPostTransaction).
  await expect.poll(() => networkCalls.marketplaceSyncCalled).toBe(true);
  networkCalls.releaseMarketplaceSync();
  await expect.poll(() => networkCalls.updateOwnerCalled).toBe(true);
});

test('V7: Abgelehnte Signatur zeigt einen Fehler, zweiter Versuch ist ohne Neuladen möglich', async ({ page }) => {
  const buyerNonceBefore = await readNonce(BUYER_ADDRESS);

  await page.goto(detailUrl);
  await connectWallet(page);

  await page.evaluate(() => {
    (window as unknown as { __kaufpfadWallet: { rejectNextSend: boolean } }).__kaufpfadWallet.rejectNextSend = true;
  });

  await page.getByRole('button', { name: 'Buy Now' }).click();
  await page.getByRole('button', { name: 'Confirm Purchase' }).click();

  await expect(page.getByText('Transaction Failed')).toBeVisible({ timeout: 30_000 });
  expect(await readNonce(BUYER_ADDRESS)).toBe(buyerNonceBefore);

  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByRole('button', { name: 'Confirm Purchase' })).toBeVisible();

  await page.getByRole('button', { name: 'Confirm Purchase' }).click();
  await expect(page.getByRole('dialog', { name: 'Purchase Successful!' })).toBeVisible({ timeout: 30_000 });
  expect((await readOwner()).toLowerCase()).toBe(BUYER_ADDRESS.toLowerCase());
});

const WRONG_CHAINS = [
  { name: 'Mainnet (Platzhalter-Adresse)', chainIdHex: '0x1' },
  { name: 'Polygon (kein Marktplatz-Eintrag)', chainIdHex: '0x89' },
  { name: 'BNB Chain (nicht in der wagmi-Config)', chainIdHex: '0x38' },
];

for (const { name, chainIdHex } of WRONG_CHAINS) {
  test(`V9: Wallet auf ${name} -> keine Transaktion, Modal zeigt einen Fehler`, async ({ page }) => {
    await page.goto(detailUrl);
    await connectWallet(page);
    await expect(page.getByText('0x95Aa...fbEC')).toBeVisible();

    await page.evaluate((nextChainIdHex) => {
      (window as unknown as { __kaufpfadWallet: TestWalletControls }).__kaufpfadWallet.setChainId(nextChainIdHex);
    }, chainIdHex);

    await page.getByRole('button', { name: 'Buy Now' }).click();
    await page.getByRole('button', { name: 'Confirm Purchase' }).click();

    // Wartet, bis die App sich entschieden hat: senden oder Fehler zeigen.
    const errorHeading = page.getByRole('heading', { name: 'Transaction Failed' });
    await expect
      .poll(async () => (await readSentTransactions(page)).length > 0 || (await errorHeading.isVisible()), {
        timeout: 30_000,
      })
      .toBe(true);

    expect(await readSentTransactions(page)).toEqual([]);
    await expect(errorHeading).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Purchase Failed' })).toContainText('switch your wallet to Sepolia');
  });
}

test('V8: Listing nach dem Laden storniert -> kein Erfolg, Fehler im Modal, NFT bleibt beim Verkäufer', async ({ page }) => {
  await page.goto(detailUrl);
  await connectWallet(page);
  await expect(page.getByRole('button', { name: 'Buy Now' })).toBeVisible();

  // Die Seite zeigt das Listing noch als aktiv, on-chain ist es weg.
  await cancelListingAsSeller(fixtureState.listingId);

  await page.getByRole('button', { name: 'Buy Now' }).click();
  await page.getByRole('button', { name: 'Confirm Purchase' }).click();

  await expect(page.getByRole('heading', { name: 'Transaction Failed' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('dialog', { name: 'Purchase Successful!' })).toHaveCount(0);
  expect((await readOwner()).toLowerCase()).toBe(SELLER_ADDRESS.toLowerCase());

  // Für den Bericht, nicht als Erwartung (Spec V8): wurde gesendet und
  // revertet, oder hat die App vorher abgebrochen?
  const sent = await readSentTransactions(page);
  const errorText = await page.getByRole('dialog', { name: 'Purchase Failed' }).innerText();
  console.log(`V8: ${sent.length} Transaktion(en) an die Wallet gegeben; Meldung: ${errorText.replace(/\s+/g, ' ')}`);
});
