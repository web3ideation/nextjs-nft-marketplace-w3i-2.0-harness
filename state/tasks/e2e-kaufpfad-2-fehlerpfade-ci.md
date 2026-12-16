SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Branch
`test/e2e-kaufpfad-2` vom aktuellen `main` anlegen. Danach `npm run check`
und `npm run test:e2e:kaufpfad` laufen lassen (erwartet: beide grün, inkl.
V9 aus `fix-kaufpfad-falsche-chain`). Ist einer rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

**Vorbedingungen:** Vertrag 1 gemergt (PR #58, 14.12.2026).
`fix-kaufpfad-falsche-chain` gemergt (PR #65, liefert V9),
`fix-swap-freigaben-falsche-chain` gemergt (PR #66). K-E4 (RPC für CI) erledigt:
Secrets gesetzt. K-E2 (Required Check) entscheidet Wolfgang später; dieser
Vertrag ändert das Ruleset nicht.

## TASK: e2e-kaufpfad-2-fehlerpfade-ci

GOAL:
Die Kaufpfad-Suite deckt V8 ab, prüft V2 streng und läuft als eigener
CI-Job `e2e-kaufpfad` bei jedem Pull Request. Prüfbar an:
- V8: Listing wird auf dem Fork storniert, nachdem die Seite geladen ist →
  „Confirm Purchase" → kein Erfolgszustand, Fehler sichtbar,
  `ownerOf` = Verkäufer. Geprüft wird **nicht**, ob eine Transaktion
  gesendet wurde (Spec V8).
- V2 streng: Jede blockierte Anfrage an einen fremden Host lässt den Test in
  `afterEach` mit dem Hostnamen scheitern, außer der Host steht in einer
  benannten Liste in `network-boundary.ts`, jeder Eintrag mit Begründung.
  Rot-Fall belegt: Host aus der Liste entfernen → Test rot mit Hostnamen.
- V10: Job `e2e-kaufpfad` in `.github/workflows/ci.yml`, Job `check`
  unverändert. Auf dem PR dieses Vertrags grün.
- Gate-Zeile in `state/gates.md` mit echtem Rot- und Grün-Fall.
- V11: ADR-0002-Nachtrag.
- `npm run check` Exit 0; Suite lokal dreimal hintereinander grün.

CONTEXT:
- [Fakt] Prüfstand: `tests/e2e/kaufpfad/` (eigene `playwright.config.ts`,
  `retries: 0`, `workers: 1`), Skript `npm run test:e2e:kaufpfad`.
- [Fakt] `network-boundary.ts` beantwortet fremde Hosts mit 403 und nennt den
  Host, lässt den Test aber nicht scheitern (V2 am 13.12.2026 von Niklas so
  abgenommen, mit Auflage „streng in Vertrag 2").
- [Fakt] `playwright.config.ts` der Suite setzt `bypassCSP: true`, weil die
  CSP der App `http://127.0.0.1` (anvil) sperrt. Die Suite prüft die CSP
  nicht; das bleibt so und wird im ADR-Nachtrag als Grenze genannt.
- [Fakt] `fork-config.ts`: Block 12.289.367, Chain-ID 11155111, Upstream aus
  `E2E_FORK_RPC_URL`, Vorgabe publicnode. Lokal lief Vertrag 1 mit Niklas'
  eigenem RPC.
- [Fakt] Der publicnode-Standard liefert keinen Zustand am Block 12.289.367:
  `cast balance … --block 12289367` → HTTP 403 „Archive requests require a
  personal token" (Niklas, 14.12.2026). CI braucht also einen
  archivfähigen RPC als Secret (K-E4).
- [Fakt] Repo-Secrets stehen Dependabot-PRs nicht zur Verfügung; dafür gibt
  es eigene Dependabot-Secrets. PR #44 ist ein Dependabot-PR.
- [Fakt] `E2E_FORK_RPC_URL` ist als Actions- und als Dependabot-Secret
  angelegt (Niklas, 16.12.2026, Key nur für Sepolia).
- [Fakt] Niklas hat die Rolle „write"; Secrets und Ruleset ändert nur ein
  Admin (Wolfgang).
- [Fakt] anvil legt einen RPC-Cache unter `~/.foundry/cache/rpc/<chain>/<block>`
  an. [Annahme] Mit `actions/cache` auf diesen Pfad (Schlüssel: Block)
  braucht ein Folgelauf kaum Upstream-Abfragen.
- [Fakt] `next build` braucht in CI `NODE_OPTIONS=--max-old-space-size=4096`;
  die Suite nutzt `next dev`, dort prüfen, ob der Heap reicht.
- [Fakt] 5-s-Timeout in `src/lib/init-services.test.ts`, zweimal
  beobachtet (13./14.12. und 16.12.2026), Wiederholung jeweils grün. Nach
  `CLAUDE.md` damit ein Muster.

SCOPE:
1. V8: Test in `kaufpfad.spec.ts`. Nach dem Laden der Detailseite Listing per
   impersoniertem Verkäufer auf anvil stornieren (`cancelListing`), dann
   kaufen. Erwartet: Fehler im Modal (Anker „Transaction Failed"),
   `ownerOf` = Verkäufer.
2. V2 streng: blockierte Hosts sammeln wie `unexpectedApiPaths`; `afterEach`
   scheitert mit Liste. Erlaubte fremde Hosts in einer Konstante mit
   Begründung je Eintrag (z. B. Wechselkurs-API); sie bekommen eine
   Fixture-Antwort statt 403. Liste aus einem Lauf ermitteln, nicht raten.
   Rot-Fall einmal erzeugen und im Bericht zitieren.
3. CI-Job `e2e-kaufpfad` (eigener Job, `needs` nichts): Node wie Job `check`,
   `npm ci`, Foundry über die offizielle Action mit **gepinnter** Version,
   `actions/cache` für den anvil-RPC-Cache, Playwright-Chromium installieren,
   `npm run test:e2e:kaufpfad`, HTML-Report als Artefakt bei Fehler.
   `E2E_FORK_RPC_URL` nur aus einem Secret, nie im Log (K-E4).
   `permissions: contents: read` bleibt. Ohne Secret (Dependabot-PR,
   Fork-PR) meldet sich der Job sichtbar als übersprungen mit Hinweis im
   Job-Summary, nicht rot und nicht stillschweigend grün; kein Rückfall auf
   den öffentlichen RPC (der liefert keinen Archivzustand). Zusätzlich
   `workflow_dispatch` mit Branch-Auswahl, damit der Job auf einem
   Dependabot-Branch (z. B. #44) manuell mit dem Actions-Secret läuft.
4. `state/gates.md`: Zeile „Kaufpfad-E2E" mit Rot-Fall (z. B. V2-Gegentest
   aus Schritt 2 oder bewusst falscher Anker, im CI-Log belegt) und Grün-Fall
   (CI-Lauf dieses PRs).
5. `docs/adr/0002-abhaengigkeiten-zurueckgestellt.md`: Nachtrag — ein PR, der
   `wagmi`, `viem` oder `@rainbow-me/rainbowkit` bewegt, wird nur mit grünem
   `e2e-kaufpfad` gemergt (bei Dependabot-PRs: grüner manueller Lauf auf dem
   Branch, verlinkt im PR); Grenzen der Suite (CSP nicht geprüft, Login per
   Signatur nicht geprüft, nur Buy Now/ETH/ERC-721, Server-APIs ersetzt).
6. `docs/development/setup.md`: CI-Job und Secret kurz nennen.
7. `CLAUDE.md`, Abschnitt „Bekannte Fallen": Eintrag zum Timeout in
   `src/lib/init-services.test.ts` (Symptom, Daten, was tun). Ursache nur
   benennen, wenn belegt; den Test nicht ändern.
8. Drei Läufe lokal, ein grüner CI-Lauf; `npm run check`.

NICHT:
- Keine Änderung an App-Code unter `src/` (Ausnahme: `data-testid`, falls ein
  Anker fehlt).
- Job `check` und seinen Namen nicht ändern; Ruleset nicht ändern (macht
  Wolfgang nach K-E2).
- Kein Bump von `wagmi`, `viem`, RainbowKit; PR #44 nicht anfassen.
- Kein Cart-, Swap-, ERC20-, ERC-1155-, Mobile-Fall.
- Kein Secret-Wert in Repo, `.env*`, Log oder Chat.
- Keine Transaktion an Sepolia live oder Mainnet.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde. Richtwert 1 Arbeitstag;
Hauptrisiko ist der CI-Job (Upstream-RPC, Laufzeit), deshalb Schritt 3 früh
auf einem Push testen.

OUTPUT:
- Geänderte `tests/e2e/kaufpfad/*`, `.github/workflows/ci.yml`,
  `state/gates.md`, `docs/adr/0002-abhaengigkeiten-zurueckgestellt.md`,
  `docs/development/setup.md`, `CLAUDE.md` (nur „Bekannte Fallen").
- Kurzbericht: V8-Ergebnis (gesendet und revertet oder vorher abgefangen),
  Liste erlaubter fremder Hosts mit Begründung, V2-Rot-Fall, Laufzeit des
  CI-Jobs mit und ohne Cache, `npm run check` Exit-Code.
- Staging nur mit expliziten Pfaden, `git diff --staged` vollständig zeigen.
  KEIN Commit ohne Freigabe von Niklas (Skill `git-flow`).

ESCALATE:
- Der CI-Job braucht einen Anbieter oder ein Secret, das K-E4 nicht abdeckt.
- Der CI-Job ist nach zwei Läufen nicht stabil grün (Upstream-Drosselung).
- V8 zeigt einen Erfolgszustand trotz storniertem Listing: anhalten, als BUG
  melden, nicht reparieren.
- Eine erlaubte fremde Anfrage lässt sich nur mit Änderung an `src/`
  vermeiden.

FOLGT: wagmi-3-Migration (PR #44) als eigener Vertrag, nach Entscheidung
K-E3 (RainbowKit, Wolfgang).
