/**
 * Schmale JSON-RPC-Hilfsfunktionen für anvil — geteilt zwischen dem
 * Fixture-Skript (`anvil-fixture.ts`, baut Fork, Listing und Snapshot auf)
 * und der Spec (`kaufpfad.spec.ts`, Snapshot/Revert je Test, Storno für V8).
 */

export interface TransactionReceipt {
  status: string;
  logs: Array<{ address: string; topics: string[] }>;
}

export async function rpcCall<T = unknown>(
  url: string,
  method: string,
  params: unknown[] = [],
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });

  const json = (await response.json()) as { result?: T; error?: { message: string } };

  if (json.error) {
    throw new Error(`${method} failed: ${json.error.message}`);
  }

  return json.result as T;
}

export async function waitForReceipt(url: string, hash: string, timeoutMs = 15_000): Promise<TransactionReceipt> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = await rpcCall<TransactionReceipt | null>(url, 'eth_getTransactionReceipt', [hash]);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No receipt for ${hash} within ${timeoutMs}ms`);
}

/**
 * Sendet als `from`, das anvil bereits impersoniert, und wartet auf eine
 * erfolgreiche Quittung. Ein Revert wirft mit der Quittung in der Meldung.
 */
export async function sendImpersonated(url: string, from: string, to: string, data: string): Promise<TransactionReceipt> {
  const hash = await rpcCall<string>(url, 'eth_sendTransaction', [{ from, to, data }]);
  const receipt = await waitForReceipt(url, hash);
  if (receipt.status !== '0x1') {
    throw new Error(`Transaction ${hash} reverted: ${JSON.stringify(receipt)}`);
  }
  return receipt;
}

export async function waitForAnvil(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      await rpcCall(url, 'eth_blockNumber');
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  throw new Error(`anvil at ${url} did not become ready within ${timeoutMs}ms`);
}
