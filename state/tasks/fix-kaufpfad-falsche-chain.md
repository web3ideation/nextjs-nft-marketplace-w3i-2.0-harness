SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Branch
`fix/kaufpfad-falsche-chain` vom aktuellen `main` anlegen. Danach
`npm run check` laufen lassen (erwartet: Exit 0). Ist er rot, anhalten und
melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: fix-kaufpfad-falsche-chain

GOAL:
Steht die Wallet auf einer anderen Chain als die, für die die App eine
Marktplatz-Adresse kennt, sendet kein Marktplatz-Schreibaufruf eine
Transaktion; der Nutzer sieht einen verständlichen Fehler. Prüfbar an:
- V9 (`specs/e2e-kaufpfad.md`): neuer Test in
  `tests/e2e/kaufpfad/kaufpfad.spec.ts` — Testwallet meldet Chain 1 →
  „Confirm Purchase" → **0** `eth_sendTransaction`-Aufrufe am Provider,
  Fehler im Modal sichtbar. Der Test ist **vor** dem Fix rot (Beleg für den
  Befund) und danach grün.
- Unit-Tests (Vitest) für die Schutzfunktion: Chain 1 (Nulladresse),
  Chain ohne Eintrag (Polygon), Sepolia (erlaubt).
- V5, V6, V7 bleiben grün; `npm run test:e2e:kaufpfad` dreimal hintereinander
  grün.
- `npm run check` Exit 0.

CONTEXT:
- [Fakt] `src/hooks/marketplace/useMarketplaceContracts.ts:17` bestimmt
  `marketplaceAddress` aus `NETWORK_CONFIG[chainId]` mit `chainId` aus
  `useChainId()` (= Chain der Wallet, solange sie in der wagmi-Config steht).
- [Fakt] `src/config/networks.ts:27-28`: Eintrag `"1"` (Mainnet) mit
  `NftMarketplace: ["0x0000000000000000000000000000000000000000"]`
  („placeholder until deployed").
- [Fakt] `src/config/wagmi.ts:62`: `chains: [sepolia, mainnet, polygon, base]`
  — Mainnet ist eine unterstützte Chain, RainbowKit zeigt dort **kein**
  „Wrong network".
- [Fakt] `src/hooks/marketplace/useMarketplacePurchase.ts:99`:
  `writeContractAsync({ address: marketplaceAddress, …, value: ethValue,
  gas: 500000 })` **ohne** `chainId`.
- [Fakt] `@wagmi/core` 2.x `writeContract` übergibt viem
  `chain: chainId ? { id: chainId } : null`; bei `null` prüft viem die Chain
  der Wallet nicht (`node_modules/@wagmi/core/src/actions/writeContract.ts`).
- [Schlussfolgerung] Wallet auf Mainnet → `purchaseListing` geht als
  Transaktion an die Nulladresse auf Mainnet, mit dem Kaufpreis als `value`.
  Die Nulladresse hat keinen Code, die Transaktion „gelingt", das ETH ist
  unwiederbringlich verloren. Fester Gas-Wert → keine Schätzung, die vorher
  scheitern würde. Ob die Wallet warnt, hängt von der Wallet ab.
- [Schlussfolgerung] Derselbe Weg gilt für Cart (`CartPage.tsx` →
  `purchaseNFT`) und für Listing-/Cancel-/Update-Aufrufe in
  `useMarketplaceListing.ts` (ohne `value`, also ohne ETH-Verlust, aber mit
  Gasverlust).
- [Annahme] Eine Chain ganz ohne Eintrag (Polygon, Base) liefert `''` als
  Adresse; viem wirft dann vermutlich vorher einen Adressfehler. Im Test
  bestätigen, nicht voraussetzen.
- [Fakt] Prüfstand aus Vertrag 1 ist auf `main` (PR #58):
  `tests/e2e/kaufpfad/`, Testwallet in `test-provider.ts`.

SCOPE:
1. **Rot zuerst.** Testwallet erweitern: `chainIdHex` pro Test umstellbar
   (`window.__kaufpfadWallet.setChainId('0x1')`, löst `chainChanged` aus),
   jeder `eth_sendTransaction`-Aufruf wird mit `chainId` und `to`
   mitgeschrieben (`window.__kaufpfadWallet.sentTransactions`). Test V9
   schreiben und auf unverändertem `main` laufen lassen. Ergebnis
   festhalten (erwartet: ein Aufruf mit `to` = Nulladresse). Dabei
   wird **nichts** an Mainnet gesendet: die Testwallet leitet alles an anvil.
2. Eine Schutzfunktion an einer Stelle (z. B. in
   `src/config/networks.ts` oder `src/hooks/marketplace/`):
   liefert für eine Chain die Marktplatz-Adresse nur, wenn sie gesetzt und
   nicht die Nulladresse ist, sonst einen typisierten Fehler mit
   verständlicher Meldung („Marketplace not available on this network —
   switch your wallet to Sepolia"). Unit-Tests dazu.
3. Alle Marktplatz-Schreibaufrufe nutzen diese Funktion **und** übergeben
   `chainId` an `writeContractAsync`/`writeContract`, damit viem eine
   abweichende Wallet-Chain ablehnt. Betroffene Aufrufe mit
   `git grep -n "writeContract" src/hooks/marketplace` ermitteln und im
   Bericht auflisten.
4. Fehler im Kaufmodal sichtbar über den vorhandenen Fehlerzustand
   („Transaction Failed" + Meldung), kein neuer UI-Baustein.
5. V9 grün, V5–V7 grün, drei Läufe hintereinander; `npm run check`.

NICHT:
- Kein Netzwerkwechsel-Dialog, kein `useSwitchChain`, keine Änderung an
  RainbowKit-Konfiguration oder `chains`-Liste in `wagmi.ts`.
- Keine Änderung an `NETWORK_CONFIG`-Werten (Mainnet bleibt Platzhalter).
- Multisig-Hooks (`src/hooks/multisig/`) nicht anfassen; dort ist die
  Mainnet-Adresse echt gewollt.
- Kein Bump von `wagmi`, `viem`, RainbowKit.
- Kein CI-Job, kein ADR-Nachtrag (Vertrag 2).
- Keine Transaktion an Sepolia live oder Mainnet.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde. Richtwert ein halber
Arbeitstag.

OUTPUT:
- Geänderte Dateien unter `src/hooks/marketplace/`, ggf. `src/config/networks.ts`,
  neue Unit-Tests, erweiterte `tests/e2e/kaufpfad/test-provider.ts` und
  `kaufpfad.spec.ts`.
- Kurzbericht: Ergebnis von Schritt 1 (rot, mit `to`/`value` des
  mitgeschriebenen Aufrufs), Liste der geschützten Aufrufe, Ausgabe der drei
  Läufe, `npm run check` Exit-Code.
- Staging nur mit expliziten Pfaden, `git diff --staged` vollständig zeigen.
  KEIN Commit ohne Freigabe von Niklas (Skill `git-flow`).

ESCALATE:
- Schritt 1 ist auf `main` grün (kein Aufruf wird gesendet): anhalten, Befund
  melden, nichts reparieren — dann war die Schlussfolgerung oben falsch.
- Der Schutz verlangt eine Änderung an der `chains`-Liste oder an RainbowKit.
- Ein Schreibaufruf lässt sich nicht ohne Umbau des Hooks schützen.

FOLGT: `state/tasks/e2e-kaufpfad-2-fehlerpfade-ci.md` (V8, strenges V2,
CI-Job, Gate-Zeile, ADR-Nachtrag). V9 ist mit diesem Vertrag erledigt.
