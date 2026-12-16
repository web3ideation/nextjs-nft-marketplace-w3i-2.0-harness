SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Vorbedingung: Der Fix
`fix-kaufpfad-falsche-chain` ist auf `main` gemergt. Ist er es nicht,
anhalten und melden. Dann Branch `fix/swap-freigaben-falsche-chain` vom
aktuellen `main` anlegen und `npm run check` laufen lassen (erwartet:
Exit 0). Ist er rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: fix-swap-freigaben-falsche-chain

GOAL:
Swap-, Wrap- und Freigabe-Transaktionen gehen nur an die Chain, für die sie
vorbereitet wurden; steht die Wallet woanders, lehnt viem den Aufruf ab und
der Nutzer sieht einen Fehler. Prüfbar an:
- Unit-Tests (Vitest), **vor** dem Fix rot, danach grün: jeder unten
  genannte Schreibaufruf wird mit `chainId` aufgerufen; bei unbekannter
  Chain wird nichts gesendet.
- Kaufpfad-Suite (`npm run test:e2e:kaufpfad`) dreimal hintereinander grün.
- `npm run check` Exit 0.

CONTEXT:
- [Fakt] Befund aus dem Bau von `fix-kaufpfad-falsche-chain` (14.12.2026,
  aus dem Code gelesen, nicht getestet): folgende Aufrufe senden ohne
  `chainId`:
  - `BuyNowModal.tsx` (Detailseite, `components/modals/`): 1inch-Swap
    `sendTransactionAsync({ to, data, value })` (um Zeile 387) und
    Swap-Quell-Freigabe (um Zeile 448);
  - `src/app/cart/components/CartPage.tsx`: Freigabe (um Zeile 779) und Swap
    (um Zeile 821); die Vorbereitung dort nutzt `chainId || 11155111`;
  - `src/hooks/tokens/useWETH.ts`: wrap, unwrap, approve
    (`getWETHAddress(chainId)` mit der Chain der Wallet);
  - `src/hooks/tokens/useERC20.ts`: `approve`;
  - `src/hooks/nfts/useNFTApproval.ts`: `approve`, `setApprovalForAll`.
- [Fakt] `@wagmi/core` 2.x reicht `chainId` als `chain: { id }` an viem
  weiter; nur dann prüft viem die Chain der Wallet (`assertCurrentChain`).
  Gilt für `writeContract` und `sendTransaction`.
- [Schlussfolgerung] Wechselt die Wallet zwischen Vorbereitung und Senden
  die Chain, geht ein Swap mit `value` an denselben Router auf der anderen
  Chain; eine Freigabe geht an eine Adresse, die auf der anderen Chain
  jemand anderem gehören kann. Beides ist nicht umkehrbar.
- [Fakt] `fix-kaufpfad-falsche-chain` hat `requireMarketplaceAddress()` in
  `src/config/networks.ts` eingeführt und `chainId` an alle Aufrufe in
  `src/hooks/marketplace/` gegeben. Muster von dort übernehmen, nicht
  neu erfinden.
- [Fakt] Wagmi-Mocks in Vitest gibt es schon
  (`src/components/layout/Web3Provider.test.tsx`).
- [Annahme] Ein E2E-Fall ist hier unverhältnismäßig: das Fork-Listing ist
  ETH, 1inch kennt Sepolia nicht. Unit-Tests reichen; im Bericht begründen,
  falls doch ein E2E-Fall billig möglich ist.

SCOPE:
1. **Rot zuerst.** Unit-Tests für `useWETH`, `useERC20`, `useNFTApproval`
   und für die Sendewege der Swaps (siehe Schritt 2) schreiben, die
   `chainId` im Aufruf erwarten und bei unbekannter Chain keinen Aufruf.
   Auf unverändertem Code laufen lassen, Ergebnis festhalten.
2. Swaps in `BuyNowModal.tsx` und `CartPage.tsx`: gemeinsame kleine
   Sendefunktion (z. B. unter `src/services/` oder `src/hooks/`), die die
   vorbereitete Transaktion mit der Chain der Vorbereitung sendet. Beide
   Stellen nutzen sie.
3. `useWETH`, `useERC20`, `useNFTApproval`: `chainId` an jeden
   Schreibaufruf; fehlt für die Chain eine Adresse, typisierter Fehler statt
   Aufruf.
4. Fehler sichtbar über die vorhandenen Fehlerzustände, kein neuer
   UI-Baustein.
5. Tests grün, Suite dreimal grün, `npm run check`.

NICHT:
- Kein Netzwerkwechsel-Dialog, keine Änderung an `chains` in `wagmi.ts` oder
  an RainbowKit.
- `src/hooks/marketplace/` nicht erneut umbauen (erledigt).
- Multisig-Hooks nicht anfassen.
- Keine Änderung an 1inch-API-Routen oder Token-Konfiguration.
- Kein Bump von `wagmi`, `viem`, RainbowKit.
- Keine Transaktion an Sepolia live oder Mainnet.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde. Richtwert ein halber
Arbeitstag.

OUTPUT:
- Geänderte Dateien wie oben, neue Unit-Tests.
- Kurzbericht: Ergebnis von Schritt 1 (rot), Liste der geschützten Aufrufe,
  `npm run check` Exit-Code, Suite-Läufe.
- Staging nur mit expliziten Pfaden, `git diff --staged` vollständig zeigen.
  KEIN Commit ohne Freigabe von Niklas (Skill `git-flow`). Diesen Vertrag als
  `state/tasks/fix-swap-freigaben-falsche-chain.md` im selben PR.

ESCALATE:
- Ein Aufruf lässt sich nur mit Umbau der 1inch-Vorbereitung schützen.
- Schritt 1 ist schon grün (der Aufruf hat `chainId`): Befund melden, diesen
  Teil nicht ändern.
- Der Schutz bricht einen bestehenden Test, dessen Erwartung fachlich
  begründet ist.

FOLGT: `state/tasks/e2e-kaufpfad-2-fehlerpfade-ci.md`.
