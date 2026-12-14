/**
 * Netzwerkgrenze für die Kaufpfad-Suite (Vertrag 1, Scope 4; V2 der Spec).
 *
 * Erlaubt sind nur: die App selbst (`WEB_BASE_URL`) und die lokale Kette
 * (`ANVIL_RPC_URL`, von der In-Page-Testwallet und von wagmis eigenem
 * RPC-Transport aus erreicht). Jeder andere Host bekommt eine 403-Antwort,
 * deren Body den Hostnamen nennt (V2) — ein `route.abort()` würde zwar auch
 * blockieren, aber in `fetch()`-Aufrufern wie `CurrencyContext` als
 * Netzwerkfehler ankommen statt als prüfbare Antwort.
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
   * Gibt die zurückgehaltene Antwort auf `/api/marketplace/sync` frei. Die App
   * leitet direkt nach den Nachlauf-Aufrufen auf `/wallet` weiter; mit sofort
   * antwortenden Stubs wäre das Erfolgsmodal weg, bevor der Test es sieht.
   */
  releaseMarketplaceSync: () => void;
}

export interface NetworkBoundaryOptions {
  detailFixture: () => unknown;
}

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
  };

  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (!isAllowedHost(url)) {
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
      void socket.close({ code: 1008, reason: `Blocked foreign host: ${new URL(socket.url()).host}` });
    },
  );

  return calls;
}
