SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Branch `test/e2e-kaufpfad-1`
vom aktuellen `main` anlegen. Danach `npm run check` laufen lassen (erwartet:
Exit 0). Ist er rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

**Vorbedingung erfüllt:** Entscheidung K-E1 (Werkzeug für die lokale Kette) hat
Niklas am 06.12.2026 getroffen: Foundry `anvil` als Fork von Sepolia.

## TASK: e2e-kaufpfad-1-pruefstand

GOAL:
`npm run test:e2e:kaufpfad` kauft auf einem lokalen Sepolia-Fork ein ETH-Listing
über Detailseite → „Buy Now" → „Confirm Purchase" und ist auf `main` (`wagmi` 2)
grün. Prüfbar an:
- V1: Skript startet Fork (gepinnter Block, Chain-ID 11155111) und App; kein
  privater Schlüssel aus der Umgebung, kein Sepolia-ETH;
- V2: Anfrage an einen fremden Host lässt den Test mit Hostnamen scheitern;
- V3: `git grep -n <Name des Test-Providers> -- src` → 0 Treffer;
- V4: drei Läufe hintereinander grün, `retries: 0` für dieses Projekt;
- V5: Verbindung über den RainbowKit-Dialog, Adresse sichtbar;
- V6: Erfolgszustand im Modal, `ownerOf` = Käufer, Verkäufer-Guthaben gestiegen,
  `/api/marketplace/sync` und `/api/nft/update-owner` aufgerufen;
- V7: Signatur abgelehnt (4001) → Nonce unverändert, Fehler sichtbar, zweiter
  Versuch ohne Neuladen möglich;
- `npm run check` Exit 0 (die neue Suite läuft dort **nicht** mit).

V-Abdeckung: `specs/e2e-kaufpfad.md` V1–V7. V8–V11 folgen in Vertrag 2.

CONTEXT:
- [Fakt] Spec: `specs/e2e-kaufpfad.md`, Abschnitte „Entschieden" 1–5 sind bindend.
- [Fakt] Ein Kaufpfad für Buy Now und Cart: `BuyNowModal.tsx:570` und
  `CartPage.tsx:926` → `useTransactionService().purchaseNFT`
  (`src/services/blockchain/transaction-service.ts:194`) → `useMarketplacePurchase`
  (`src/hooks/marketplace/useMarketplacePurchase.ts`, `writeContractAsync`
  `purchaseListing`, `gas: 500000`, danach `waitForTransactionReceipt`).
- [Fakt] Ohne `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` nimmt `src/config/wagmi.ts`
  `connectorsForWallets([injectedWallet, coinbaseWallet])`; Sepolia-Transport ist
  `fallback([webSocket(SEPOLIA_WSS), http(SEPOLIA_HTTP)])` im Browser.
  [Annahme] Ist `NEXT_PUBLIC_WSS_SEPOLIA` leer, scheitert der WebSocket-Zweig und
  `fallback` nimmt HTTP. Prüfen; falls nicht, `NEXT_PUBLIC_WSS_SEPOLIA` auf den
  WebSocket-Endpunkt von anvil setzen (anvil bedient HTTP und WS auf einem Port).
- [Fakt] Diamond auf Sepolia: `0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC`
  (`src/config/networks.ts`). Getter `getListingByListingId`, `getNextListingId`
  in `src/config/abis/getter-facet.ts`; `purchaseListing`, `cancelListing` in
  `src/config/abis/ideation-market-facet.ts`.
- [Fakt] Detailseite lädt über `useMarketplaceItemDetail`
  (`/api/nft/detail?contractAddress=…&tokenId=…`); `BuyNowModal.tsx` ruft nach dem
  Kauf `/api/marketplace/sync` (Zeile 614) und `/api/nft/update-owner` (Zeile 627).
- [Fakt] `playwright.config.ts`: kein `webServer`, keine `projects`,
  `retries: 2` unter CI. Bestehende Specs `smoke.spec.ts` und
  `oneinch-swap.sanity.spec.ts` dürfen sich im Verhalten nicht ändern.
- [Annahme] anvil läuft auf Niklas' Rechner (Windows). Foundry bietet Windows-Binärdateien;
  geht das nicht, ESCALATE statt WSL-Umbau.
- [offene Frage] O1 der Spec: Listing auf dem Fork per Impersonation eines Halters
  einer whitelisted Collection; sonst Test-ERC-721 + Impersonation des Diamond-Owners.
  Beides nur auf dem Fork.
- [offene Frage] O2 der Spec: stabiler Anker für den Fehlerzustand.

SCOPE:
1. Upstream-RPC und Block festlegen: Sepolia-Block als Konstante in einer Datei
   unter `tests/e2e/kaufpfad/`, Upstream-URL aus `E2E_FORK_RPC_URL` mit
   Vorgabewert `https://ethereum-sepolia-rpc.publicnode.com` (bereits Vorgabe in
   `wagmi.ts`, kein neuer Anbieter).
2. Fixture für die Kette: anvil starten (`--fork-url`, `--fork-block-number`,
   Chain-ID bleibt 11155111), warten bis bereit, nach dem Lauf beenden. Listing
   für den Test herstellen (O1), Käufer = vorfinanziertes anvil-Konto.
   Zustand pro Test per `evm_snapshot`/`evm_revert` zurücksetzen.
3. Test-Provider: Init-Skript, das `window.ethereum` als EIP-1193-Provider bereitstellt
   und per EIP-6963 ankündigt; leitet Anfragen an anvil weiter, liefert das
   Käuferkonto für `eth_requestAccounts`/`eth_accounts`, kann pro Test auf
   `eth_sendTransaction` mit Fehler 4001 antworten. Liegt unter `tests/e2e/`.
4. Netzwerkgrenze: `page.route` für `/api/nft/detail` und weitere Lese-APIs der
   Detailseite (Fixture aus dem Fork-Zustand), Abfangen von
   `/api/marketplace/sync` und `/api/nft/update-owner`, alle fremden Hosts
   blockieren mit lesbarer Meldung (V2).
5. `playwright.config.ts`: Projekt `kaufpfad` (testDir `tests/e2e/kaufpfad`,
   `retries: 0`, `webServer` mit `NEXT_PUBLIC_RPC_SEPOLIA` auf anvil, ohne
   WalletConnect-ID, `APP_RUNTIME_ROLE=web`), bestehende Specs als eigenes Projekt
   unverändert. Skript `test:e2e:kaufpfad` in `package.json`.
6. Tests V5, V6, V7 in `tests/e2e/kaufpfad/kaufpfad.spec.ts`; Anker über Rolle und
   Text, `data-testid` nur wo nötig (Entscheidung 2).
7. `docs/development/setup.md`: Abschnitt „E2E Kaufpfad lokal" (Foundry
   installieren, Skript, Umgebungsvariablen). `state/tooling.md`: Zeile für Foundry
   nach Skill `werkzeug-auswahl`.
8. Drei Läufe hintereinander, Ausgabe festhalten (V4). `npm run check`.

NICHT:
- Kein Bump von `wagmi`, `viem`, `@rainbow-me/rainbowkit`, kein Anfassen von PR #44.
- Keine Änderung an `src/config/wagmi.ts`, `useMarketplacePurchase.ts`,
  `transaction-service.ts` außer `data-testid`; keine Testweiche im App-Code.
- Kein CI-Job, keine Änderung an `.github/workflows/ci.yml`, kein ADR-Nachtrag
  (Vertrag 2).
- Kein Revert-Fall (V8), kein Falsche-Chain-Fall (V9) (Vertrag 2).
- Keine Cart-, Swap-, 1inch-, ERC20-, ERC-1155-Fälle; kein Mobile-Projekt.
- Keine Transaktion an Sepolia live oder Mainnet; kein privater Schlüssel in Repo,
  `.env*` oder Secrets.
- `smoke.spec.ts` und `oneinch-swap.sanity.spec.ts` nicht ändern.

FOLGT: `state/tasks/e2e-kaufpfad-2-fehlerpfade-ci.md` — V8, V9, CI-Job
`e2e-kaufpfad` (Foundry-Installation gepinnt, Fork-Cache), Zeile in
`state/gates.md` mit Rot- und Grün-Fall, ADR-0002-Nachtrag (V11). Wird nach der
Abnahme dieses Vertrags und nach Entscheidung K-E2 geschrieben.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde. Richtwert 1 Arbeitstag;
Hauptrisiko ist O1 (Listing auf dem Fork), deshalb zuerst Schritt 2.

OUTPUT:
- Neue Dateien unter `tests/e2e/kaufpfad/`, geänderte `playwright.config.ts`,
  `package.json` (nur `scripts`), `docs/development/setup.md`, `state/tooling.md`,
  ggf. `data-testid` in `BuyNowModal.tsx`.
- Kurzbericht: gewählter Block und Listing-Herstellung (O1), Antwort auf O2, Ausgabe
  der drei Läufe, `npm run check` Exit-Code, Laufzeit der Suite.
- Staging nur mit expliziten Pfaden, `git diff --staged` vollständig zeigen.
  KEIN Commit ohne Freigabe von Niklas (Skill `git-flow`).

ESCALATE:
- anvil lässt sich auf dem Rechner nicht ohne Umbau der Entwicklungsumgebung
  betreiben.
- O1 geht nur mit einer Aktion auf Sepolia live (Listing anlegen, Mint, Whitelist).
  Nichts davon selbst tun.
- Der Test verlangt eine Änderung an App-Code jenseits von `data-testid`.
- Der Happy Path (V6) ist auf `main` rot: anhalten, Befund melden, nicht den Kaufpfad
  reparieren.
- Upstream-RPC drosselt so, dass V4 nicht erreichbar ist (neuer Anbieter wäre
  Entscheidung von Niklas/Wolfgang).
