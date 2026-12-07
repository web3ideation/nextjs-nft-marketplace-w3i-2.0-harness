# Spec — E2E-Abdeckung des Kaufpfads

**Stand:** 06.12.2026 · **Anlass:** Vorbedingung aus
`docs/adr/0002-abhaengigkeiten-zurueckgestellt.md` für den `wagmi`-3-/`viem`-Sprung
(Dependabot-PR #44). **Bezug zur Haupt-Spec:** liefert den Prüfstand, auf dem V40,
V50 und V54 aus `specs/marktplatz-fertigstellung.md` später aufsetzen; ersetzt sie
nicht.

**Ziel in einem Satz:** Ein automatisierter Browser-Test kauft auf einer lokalen
Kopie von Sepolia ein gelistetes NFT über dieselbe Oberfläche, dieselbe
Wallet-Anbindung (RainbowKit → wagmi → viem) und denselben Diamond-Contract wie ein
echter Käufer, ohne echtes Geld, ohne Testnet-Guthaben und ohne Schlüssel im Repo
oder in den CI-Secrets.

---

## Problem & Nutzer

`[Fakt]` ADR 0002 macht eine E2E-Abdeckung des Kaufpfads zur Vorbedingung für jeden
Sammelbump, der `viem` bewegt, „weil `viem` direkt unter Wallet-Signatur und
Contract-Aufrufen sitzt". Die Vorbedingung gilt laut den Nachträgen vom 04.12. und
06.12.2026 unverändert für `wagmi` 3.

`[Fakt]` Heute gibt es zwei E2E-Dateien: `tests/e2e/smoke.spec.ts` (Startseite und
Admin-Login laden) und `tests/e2e/oneinch-swap.sanity.spec.ts` (prüft nur, ob
Bedienelemente des Swap-Panels sichtbar sind; überspringt sich ohne gesetzte
`E2E_ONEINCH_*`-URLs). Keiner der beiden verbindet eine Wallet oder sendet eine
Transaktion. `playwright.config.ts` hat keinen `webServer` und keine `projects`.

`[Fakt]` Beide Kaufwege der Oberfläche laufen über einen Codepfad: `BuyNowModal.tsx`
(Zeile 570) und `CartPage.tsx` (Zeile 926) rufen `useTransactionService().purchaseNFT`,
das `useMarketplacePurchase` nutzt (`transaction-service.ts:194`). Dort sendet
`writeContractAsync` `purchaseListing` an den Diamond mit festem `gas: 500000`
und wartet per `publicClient.waitForTransactionReceipt` auf den Beleg.

`[Fakt]` PR #44 (`wagmi` 2.19.5 → 3.7.12, `viem` 2.46.2 → 2.58.10) ist in CI rot:
`tsc` meldet `Property 'formatted' does not exist` an `useBalance` in vier Dateien
(`MultisigWalletSidebar.tsx`, `WalletOperationBuilder.tsx` ×2, `MarketplaceNavbar.tsx`).
`[Fakt]` `@rainbow-me/rainbowkit` 2.2.11 (neueste Version, `npm view` am 06.12.2026)
verlangt `wagmi: ^2.9.0` als Peer. `[Fakt]` `.npmrc` setzt `legacy-peer-deps=true`,
`npm ci` meldet den Konflikt deshalb nicht. `[Schlussfolgerung]` Ob RainbowKit 2 mit
`wagmi` 3 zur Laufzeit funktioniert, sagt weder `tsc` noch `npm ci`, und genau diese
Lücke soll der Test schließen.

**Nutzer:** Buyer (Kauf), mittelbar alle, die Abhängigkeits-PRs freigeben (Niklas,
Wolfgang).

---

## Entschieden (vor dem Plan geklärt)

1. **Werkzeug: Playwright, kein Wallet-Extension-Treiber.** Playwright ist bereits
   Dev-Abhängigkeit. Die Wallet wird per `page.addInitScript` als EIP-1193-Provider
   in `window.ethereum` eingesetzt und per EIP-6963 angekündigt; RainbowKit findet
   sie über den vorhandenen `injectedWallet`. Begründung: Ziel ist eine Regression
   in RainbowKit/wagmi/viem, nicht in MetaMask. Extension-Treiber (z. B. Synpress)
   brauchen einen sichtbaren Browser, eine Extension-Version und sind
   erfahrungsgemäß brüchig.
2. **Kein Testcode im Produktionsbundle.** Keine Mock-Connectors in
   `src/config/wagmi.ts`, keine Umgebungsweiche für Tests. Erlaubt sind
   `data-testid`-Attribute, wenn Rolle/Text nicht eindeutig sind.
3. **Serverseite an der Netzwerkgrenze ersetzt.** `/api/nft/detail` und die übrigen
   Lese-APIs der Detailseite liefern Fixtures per `page.route`; `/api/marketplace/sync`
   und `/api/nft/update-owner` werden abgefangen und nur auf Aufruf geprüft.
   Begründung: Getestet wird die Client-Kette bis zum Contract; MongoDB, TheGraph
   und Plattform sind eigene Vertrauensgrenzen mit eigenen Tests.
4. **Kaufart: Buy Now, natives ETH, ERC-721.** Das ist der einzige Pfad ohne
   1inch-, WETH- oder Approval-Schritt.
5. **Wallet-Verbindung ohne WalletConnect.** Der Testserver startet ohne
   `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`, damit `wagmi.ts` den Zweig
   `connectorsForWallets([injectedWallet, coinbaseWallet])` nimmt.

6. **Kette: Foundry `anvil` als Fork von Sepolia** an gepinntem Block (Entscheidung
   K-E1, Niklas, 06.12.2026). Begründung: echter Diamond-Bytecode, kein Geld, keine
   Schlüssel, deterministisch. Verworfen: Sepolia live (Faucet-ETH, Schlüssel als
   CI-Secret, verbraucht echte Listings) und Hardhat-Fork (mehr JS-Abhängigkeiten).

---

## Gewünschtes Verhalten

### A. Prüfstand — `playwright.config.ts`, `tests/e2e/kaufpfad/`

- **V1** `npm run test:e2e:kaufpfad` startet die lokale Kette als Fork von Sepolia an
  einem fest eingetragenen Block, startet die App und führt die Kaufpfad-Tests aus.
  Prüfbar: `eth_chainId` der lokalen Kette liefert `0xaa36a7`; der Lauf liest weder
  einen privaten Schlüssel aus einer Umgebungsvariable noch braucht er Sepolia-ETH.
  Heute: kein solches Skript.
- **V2** Im Browser des Tests erreicht keine Anfrage einen Host außer der App und der
  lokalen Kette. Prüfbar: Ein Test, der absichtlich einen fremden Host anfragt,
  scheitert mit einer Meldung, die den Host nennt.
- **V3** `git grep` nach dem Namen des Test-Providers unter `src/` liefert 0 Treffer
  (Entscheidung 2).
- **V4** Die Kaufpfad-Suite läuft dreimal hintereinander grün mit `retries: 0`.

### B. Kaufpfad — Detailseite und `BuyNowModal.tsx`

- **V5** `[Bestand]` Klick auf „Connect Wallet", Wahl der Browser-Wallet im
  RainbowKit-Dialog → die Adresse des Testkontos erscheint in der Navigation.
- **V6** `[Bestand]` Detailseite eines ETH-Listings → „Buy Now" → „Confirm Purchase"
  → die Transaktion wird auf der lokalen Kette gemint, das Modal zeigt den
  Erfolgszustand. Danach gilt on-chain: `ownerOf(tokenId)` ist der Käufer; das
  Guthaben des Verkäufers ist gestiegen; die App hat `/api/marketplace/sync` und
  `/api/nft/update-owner` aufgerufen.
- **V7** `[Bestand]` Lehnt die Wallet die Signatur ab (Provider antwortet auf
  `eth_sendTransaction` mit Fehlercode 4001), entsteht keine Transaktion (Nonce des
  Käufers unverändert), das Modal zeigt einen Fehler, und ein zweiter Versuch ist
  ohne Neuladen möglich.
- **V8** `[Bestand]` Ist das Listing zwischen Öffnen der Seite und Bestätigen
  storniert worden (auf der lokalen Kette herbeigeführt), zeigt das Modal keinen
  Erfolgszustand, sondern einen Fehler, und das NFT bleibt beim Verkäufer.
  Geprüft wird **nicht**, ob eine Transaktion gesendet wurde: heute wird sie
  gesendet und revertet; nach V40 der Haupt-Spec wird sie vorher abgefangen.
  Beides muss den Test bestehen.
- **V9** Meldet die Wallet eine andere Chain als Sepolia (Chain 1), sendet der
  Kaufpfad nichts an Chain 1. `[offene Frage]` Heutiges Verhalten ungeprüft (O3).

### C. Gate — `.github/workflows/ci.yml`, ADR 0002

- **V10** Ein eigener CI-Job `e2e-kaufpfad` führt V1 bis V9 bei jedem Pull Request
  aus; der bestehende Job `check` bleibt unverändert.
- **V11** Auf `main` (`wagmi` 2) ist die Suite grün, bevor sie als Maßstab für
  PR #44 dient. Ein ADR-0002-Nachtrag hält fest: Ein PR, der `wagmi`, `viem` oder
  `@rainbow-me/rainbowkit` bewegt, wird nur mit grünem `e2e-kaufpfad` gemergt.

---

## Nicht-Ziele

- **Die `wagmi`-3-Migration selbst (PR #44).** Eigener Vertrag nach V11; vermischt
  würde ein roter Test nicht zuzuordnen sein (Migration oder Test falsch?).
- **Ersatz für RainbowKit.** Folgt aus dem Peer-Befund oben, ist aber eine
  Architektur- und UI-Entscheidung, keine Testarbeit.
- **Cart-Oberfläche.** Gleicher Codepfad wie Buy Now (siehe Problem); die
  zusätzliche UI ist Folgearbeit, kein Vorbehalt für #44.
- **Swap, 1inch, ERC20- und WETH-Listings, NFT-Tausch, ERC-1155.** V50 der
  Haupt-Spec mit offener Frage P4; 1inch braucht eine Mainnet-API, die der
  Fork nicht hat.
- **Mobile-Projekt (V54).** Verlangt Breakpoints in `BuyNowModal.tsx`, das ist
  Produktarbeit. Ein Projekt-Eintrag kommt mit V54.
- **V40 (Simulation vor dem Senden).** Produktänderung, nicht Test; V8 ist so
  geschnitten, dass sie danach weiter gilt.
- **Echte Wallet-Extension, WalletConnect, Sepolia live, Mainnet.** Keine
  Transaktion verlässt die lokale Kette.
- **Serverseitige Wirkung von Sync und Owner-Update.** Nur der Aufruf wird geprüft.

---

## Constraints

- `[Fakt]` Die Cloud-Sandbox der Projekt-Threads erreicht keinen Sepolia-RPC
  (06.12.2026: `ethereum-sepolia-rpc.publicnode.com` vom Proxy mit 403 abgewiesen).
  Gebaut und abgenommen wird lokal (Niklas) und auf GitHub-Runnern.
- `[Fakt]` `npm run check` bleibt ohne Netz und ohne Build lauffähig; die neue Suite
  gehört **nicht** hinein.
- `[Fakt]` `next build` braucht in CI `NODE_OPTIONS=--max-old-space-size=4096`
  (`ci.yml`, Schritt „Build").
- `[Fakt]` `wagmi.ts` nimmt die Sepolia-RPC-URL aus `NEXT_PUBLIC_RPC_SEPOLIA`;
  `NEXT_PUBLIC_*` wird beim Build eingebacken. Der Testserver muss mit der URL der
  lokalen Kette gebaut oder im Dev-Modus gestartet werden.
- `[Fakt]` `NETWORK_CONFIG["11155111"].NftMarketplace` ist
  `0x1107Eb26D47A5bF88E9a9F97cbC7EA38c3E1D7EC`; die lokale Kette muss Chain-ID
  11155111 behalten, sonst greift diese Adresse nicht.
- Keine Versionsnummern in Prosa; Werkzeugversionen stehen in `package.json` bzw.
  im CI-Workflow.

---

## Offene Fragen

- **O1** Gibt es am gepinnten Block einen Halter eines ERC-721 aus einer
  whitelisted Collection, über den sich auf dem Fork ein Listing anlegen lässt
  (Impersonation)? Falls nein: Test-ERC-721 auf dem Fork einsetzen und per
  Impersonation des Diamond-Owners whitelisten — nur auf dem Fork.
- **O2** Wortlaut und Ort der Fehleranzeige in `BuyNowModal.tsx` bei abgelehnter
  Signatur (V7); der Test soll auf einen stabilen Anker zielen, nicht auf
  Fehlertexte aus viem.
- **O3** Verhalten bei falscher Chain (V9): Wechselaufforderung, gesperrter Button
  oder gar nichts?
- **O4** Wird `e2e-kaufpfad` Required Status Check im Ruleset für `main`?
  (Entscheidung K-E2, fällig mit dem zweiten Vertrag.)
- **O5** Läuft RainbowKit 2 mit `wagmi` 3 zur Laufzeit? Beantwortet erst der Test
  auf dem Branch von #44.
