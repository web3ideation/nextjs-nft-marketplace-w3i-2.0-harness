/**
 * Schmale JSON-RPC-Hilfsfunktion für anvil — geteilt zwischen dem
 * Fixture-Skript (`anvil-fixture.ts`, baut Fork, Listing und Snapshot auf)
 * und der Spec (`kaufpfad.spec.ts`, Snapshot/Revert je Test).
 */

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
