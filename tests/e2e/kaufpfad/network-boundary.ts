/**
 * Netzwerkgrenze für die Kaufpfad-Suite (Vertrag 1, Scope 4; V2 der Spec).
 *
 * Durchgelassen werden nur: die App selbst (`WEB_BASE_URL`) und die lokale
 * Kette (`ANVIL_RPC_URL`, von der In-Page-Testwallet und von wagmis eigenem
 * RPC-Transport aus erreicht). Fremde Hosts in `ALLOWED_FOREIGN_HOSTS` bekommen
 * eine feste Fixture-Antwort, jeder Eintrag mit Begründung. Jeder andere Host
 * bekommt eine 403-Antwort, deren Body den Hostnamen nennt, und landet in
 * `blockedHosts`: Die Spec lässt den Test dann in `afterEach` mit dem Host
 * scheitern (V2 streng, Vertrag 2). Ein `route.abort()` würde zwar auch
 * blockieren, aber in `fetch()`-Aufrufern als Netzwerkfehler ankommen statt
 * als prüfbare Antwort.
 *
 * **Jede** gleichherkünftige `/api/**`-Anfrage bekommt eine Stub-Antwort,
 * keine erreicht die echte Route: Die Testumgebung hat kein MongoDB
 * (`MONGODB_URI` fehlt), und Routen, die davon abhängen, antworten sonst mit
 * 500 — das lässt globale Provider (Collections, WalletNFTs, NFTStats, …),
 * die auf jeder Seite mitladen, in enge Fehler-Schleifen laufen, die den
 * Browser-Tab binnen Sekunden unbedienbar machen (beobachtet: schon ein
 * einziger 500 auf `/api/collections` reicht, danach reagiert die Seite auf
 * keinen CDP-Befehl mehr, nicht einmal `page.title()`). `/api/nft/detail`,
 * `/api/marketplace/sync` und `/api/nft/update-owner` bekommen eine
 * zugeschnittene Antwort (Fixture aus dem Fork-Zustand bzw. Zähler für V6),
 * ebenso die Nutzer-APIs nach dem Verbinden (`buildUserApiFixture`);
 * alle anderen eine generische leere Erfolgsantwort. Pfade außerhalb von
 * `KNOWN_GENERIC_API_PATHS` werden zusätzlich gesammelt — ein neuer,
 * bislang unbekannter `/api/**`-Aufruf lässt den Test in `afterEach`
 * mit dem Pfad in der Meldung scheitern, statt still eine Fixture zu
 * erfinden, die niemand geprüft hat.
 */

import type { Page, Route } from '@playwright/test';
import { WEB_BASE_URL, ANVIL_HOST, ANVIL_PORT } from './fork-config';
import { buildUserApiFixture } from './fixtures';

export interface NetworkBoundaryCalls {
  marketplaceSyncCalled: boolean;
  updateOwnerCalled: boolean;
  unexpectedApiPaths: Set<string>;
  /**
   * Fremde Hosts (HTTP und WebSocket), die geblockt wurden. Nicht leer am
   * Testende heißt: Die App hat etwas außerhalb der Testgrenze angefragt, das
   * in keiner geprüften Liste steht (V2 streng, Vertrag 2).
   */
  blockedHosts: Set<string>;
  /**
   * Gibt die zurückgehaltene Antwort auf `/api/marketplace/sync` frei. Die App
   * leitet direkt nach den Nachlauf-Aufrufen auf `/wallet` weiter; mit sofort
   * antwortenden Stubs wäre das Erfolgsmodal weg, bevor der Test es sieht.
   */
  releaseMarketplaceSync: () => void;
}

export interface NetworkBoundaryOptions {
  detailFixture: () => unknown;
}

interface ForeignHostFixture {
  /** Warum die App diesen Host anfragt und warum eine feste Antwort genügt. */
  reason: string;
  respond: (url: URL, postData: string | null) => { status: number; body: string };
}

/**
 * Antwort für die JSON-RPC-Transporte fremder Chains: ein Fehler, den viem
 * nicht wiederholt (-32002 „resource unavailable"; -32603 und HTTP 403 würden
 * Retries auslösen). Echo der `id`, auch für Batch-Anfragen.
 */
function jsonRpcUnavailable(_url: URL, postData: string | null): { status: number; body: string } {
  const error = { code: -32002, message: 'No RPC for this chain in the purchase path test (fixture)' };
  const parsed: unknown = postData ? JSON.parse(postData) : null;
  const ids = (Array.isArray(parsed) ? parsed : [parsed]).map((entry) =>
    entry && typeof entry === 'object' && 'id' in entry ? (entry as { id: unknown }).id : null,
  );
  const responses = ids.map((id) => ({ jsonrpc: '2.0', id, error }));
  return { status: 200, body: JSON.stringify(Array.isArray(parsed) ? responses : responses[0]) };
}

/**
 * Fremde Hosts, die die App beim Kaufpfad anfragt und die eine feste Antwort
 * bekommen statt 403. Ermittelt aus einem echten Lauf der Suite (16.12.2026,
 * alle Tests), nicht geraten. Ein Host, der hier fehlt, lässt den Test
 * scheitern; ein neuer Eintrag braucht eine Begründung.
 */
export const ALLOWED_FOREIGN_HOSTS: Readonly<Record<string, ForeignHostFixture>> = {
  'api.coinbase.com': {
    reason:
      'CurrencyContext lädt den ETH-Kurs für die USD-Anzeige (exchange-rates?currency=ETH). ' +
      'Fester Kurs, damit die Anzeige nicht vom Tageskurs abhängt.',
    respond: () => ({
      status: 200,
      body: JSON.stringify({ data: { currency: 'ETH', rates: { USD: '3500.00' } } }),
    }),
  },
  'eth.llamarpc.com': {
    reason:
      'wagmi-Transport für Mainnet (src/config/wagmi.ts): RainbowKit fragt nach dem Verbinden ' +
      'den ENS-Namen der Adresse auf Mainnet ab. Ohne Mainnet im Test gibt es keinen Namen, ' +
      'die Navigation zeigt die gekürzte Adresse (V5).',
    respond: jsonRpcUnavailable,
  },
  'polygon.llamarpc.com': {
    reason:
      'wagmi-Transport für Polygon: Nur in V9 (Wallet auf Polygon) fragt die App dort den ' +
      'Kontostand ab. Der Test prüft nur, dass nichts gesendet wird.',
    respond: jsonRpcUnavailable,
  },
};

function isAllowedHost(url: URL): boolean {
  const appUrl = new URL(WEB_BASE_URL);
  if (url.hostname === appUrl.hostname && url.port === appUrl.port) return true;
  if (url.hostname === ANVIL_HOST && url.port === String(ANVIL_PORT)) return true;
  return false;
}

// Vom Detailseiten-Baum und den globalen Providern (ClientLayout) tatsächlich
// aufgerufene Lese-APIs jenseits von `/api/nft/detail` — per Live-Mitschnitt
// (Playwright-Requestlog gegen die laufende Seite) und Code-Lesung
// (CollectionsService, WalletNFTsService/-Enricher, NFTStatsService/-Context,
// useServerEvents) ermittelt, 07.12.2026. Bekommen die generische leere
// Erfolgsantwort, lösen aber KEINEN Testfehler aus.
const KNOWN_GENERIC_API_PATHS = new Set([
  '/api/nft/stats',
  '/api/wallet/nfts',
  '/api/nft/insights',
  '/api/marketplace/items',
  '/api/events/subscribe',
]);

function genericStubBody(): string {
  return JSON.stringify({ success: true, data: {} });
}

export async function installNetworkBoundary(
  page: Page,
  options: NetworkBoundaryOptions,
): Promise<NetworkBoundaryCalls> {
  let releaseMarketplaceSync: () => void = () => undefined;
  const marketplaceSyncReleased = new Promise<void>((resolve) => {
    releaseMarketplaceSync = resolve;
  });

  const calls: NetworkBoundaryCalls = {
    releaseMarketplaceSync,
    marketplaceSyncCalled: false,
    updateOwnerCalled: false,
    unexpectedApiPaths: new Set(),
    blockedHosts: new Set(),
  };

  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    const foreignFixture = ALLOWED_FOREIGN_HOSTS[url.host];
    if (!isAllowedHost(url) && foreignFixture) {
      const { status, body } = foreignFixture.respond(url, request.postData());
      await route.fulfill({ status, contentType: 'application/json', body });
      return;
    }

    if (!isAllowedHost(url)) {
      calls.blockedHosts.add(url.host);
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: `Blocked request to foreign host: ${url.host}` }),
      });
      return;
    }

    if (url.pathname === '/api/nft/detail') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: options.detailFixture() }),
      });
      return;
    }

    if (url.pathname === '/api/marketplace/sync') {
      calls.marketplaceSyncCalled = true;
      await marketplaceSyncReleased;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { triggered: true } }),
      });
      return;
    }

    if (url.pathname === '/api/nft/update-owner') {
      calls.updateOwnerCalled = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { updated: true } }),
      });
      return;
    }

    if (url.pathname === '/api/collections') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { collections: [], count: 0 } }),
      });
      return;
    }

    const userApiFixture = buildUserApiFixture(request.method(), url);
    if (userApiFixture !== undefined) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: userApiFixture }),
      });
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      if (!KNOWN_GENERIC_API_PATHS.has(url.pathname)) {
        calls.unexpectedApiPaths.add(url.pathname);
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: genericStubBody(),
      });
      return;
    }

    await route.continue();
  });

  // `page.route` sieht keine WebSockets, fremde wss-Hosts brauchen eine eigene Sperre.
  await page.routeWebSocket(
    (url) => !isAllowedHost(url),
    (socket) => {
      calls.blockedHosts.add(new URL(socket.url()).host);
      void socket.close({ code: 1008, reason: `Blocked foreign host: ${new URL(socket.url()).host}` });
    },
  );

  return calls;
}
