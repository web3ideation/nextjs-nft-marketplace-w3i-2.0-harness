# ADR-0002 — Abhängigkeits-Sanierung zurückgestellt, Audit-Schwellwert bleibt `critical`

**Datum:** 2026-09-09
**Status:** Entschieden

## Kontext

Der CI-Schritt „Dependency audit" lautet
`npm audit --omit=dev --audit-level=critical` und läuft **vor** `npm run build`.
Der Schwellwert `critical` wurde am 08.09.2026 während der CI-Reparatur gesetzt —
außerhalb eines Handoff-Vertrags. Er steht seither in keinem ADR, in keinem
Assumption-Ledger und in keiner Zeile von `state/gates.md`. Damit ist er formal
nicht von einer stillen Lockerung zu unterscheiden. Dieses ADR holt die
Entscheidung nach.

Messung vom 09.09.2026:

- `npm audit --omit=dev` meldet „54 vulnerabilities (2 low, 38 moderate, 14 high)".
  **Keine kritische.**
- Ohne `--omit=dev` meldet dieselbe Messung
  „61 vulnerabilities (2 low, 40 moderate, 18 high, 1 critical)".

Daraus folgt: die eine kritische Schwachstelle steckt ausschließlich in
Dev-Abhängigkeiten und erreicht kein Produktionsartefakt. Am 09.09.2026 ist der
Build gelaufen, der Audit-Schritt war also grün.

`npm audit fix --dry-run` am 09.09.2026 meldet
„added 35 packages, removed 96 packages, changed 141 packages". Darunter
`vite 7.3.1 => 8.2.2` (Hauptversionssprung), `vitest 4.0.18 => 4.1.11`,
`viem 2.46.2 => 2.56.3`, `@sentry/* 10.43.0 => 10.74.0` sowie die Entfernung des
gesamten OpenTelemetry-Instrumentierungsbaums unter Sentry.

`@vitest/coverage-v8` ist in `package.json` **exakt** auf `4.0.18` festgelegt,
ohne Caret, weil sein Peer-Range exakt `"vitest": "4.0.18"` verlangt. Ein Bump
von vitest auf `4.1.11` ohne denselben Bump beim Coverage-Provider hat am
08.09.2026 den Fehler
`SyntaxError: The requested module 'vitest/node' does not provide an export named 'BaseCoverageProvider'`
erzeugt und die CI rot gemacht.

`npm audit fix` ist in diesem Repo also kein Patch, sondern ein Umbau des
Abhängigkeitsbaums.

## Optionen

1. **`npm audit fix` jetzt ausführen** — beseitigt in einem Lauf den größten Teil
   der 54 Befunde. Bezahlt wird das mit einem Umbau von 141 geänderten, 96
   entfernten und 35 neuen Paketen in einem einzigen Schritt. Drei Risikopunkte:
   der vite-Hauptversionssprung (7 → 8, unbekannte Bruchstellen im Build- und
   Testpfad), der vitest-Bump gegen den exakten Coverage-Pin (bekannter,
   bereits einmal eingetretener CI-Ausfall), und `viem`, das direkt unter
   Wallet-Signatur und Contract-Aufrufen sitzt — für den Kaufpfad existiert
   **keine** E2E-Abdeckung, ein Regress dort fiele erst im Betrieb auf.
2. **Einzelne Pakete gezielt anheben** (`axios`, `undici`, `form-data`, `hono`,
   `h3`) — kleinerer Eingriff pro Schritt, jeder Bump einzeln prüfbar. Die
   genannten Pakete liegen aber überwiegend als transitive Abhängigkeiten im
   Baum; ein gezieltes Anheben verlangt Overrides im Lockfile, die an den
   Auflösungsregeln der Elternpakete vorbei erzwungen werden. Das erzeugt einen
   Zustand, den kein `npm install` aus `package.json` reproduziert, und
   verschiebt die eigentliche Sanierung nur in eine schwerer zu lesende Form.
   Zudem senkt es die Befundzahl, ohne die drei Risikopunkte aus Option 1 zu
   berühren — die stecken in `vite`, `vitest` und `viem`, nicht in diesen fünf.
3. **Zurückstellen und den Schwellwert `critical` belassen** — der Audit bleibt
   als Gate scharf gegen genau die Klasse, die ein Produktionsartefakt erreichen
   könnte. Die 14 High-Befunde bleiben offen und sichtbar, statt in einem
   Sammelbump unbemerkt mit- oder wegverändert zu werden.

## Entscheidung

Option 3: zurückstellen, `--audit-level=critical` bleibt unverändert in
`.github/workflows/ci.yml`.

## Begründung

Die drei Risikopunkte aus Option 1 sind nicht gleichwertig zur behobenen Gefahr.
Kein Befund im Produktionsbaum ist kritisch; die einzige kritische Schwachstelle
liegt in Dev-Abhängigkeiten und wird nicht ausgeliefert. Dem steht ein Eingriff
gegenüber, der den Testrahmen (`vite`/`vitest`) und die Wallet-Schicht (`viem`)
gleichzeitig bewegt — und zwar genau dort, wo die Absicherung am dünnsten ist:
für den Kaufpfad gibt es keine E2E-Abdeckung, die einen Regress in `viem` fangen
würde. Ein Sammelbump ohne diese Abdeckung ist keine Sanierung, sondern eine
Wette.

Der vitest-Bump ist kein theoretisches Risiko: derselbe Schritt hat am
08.09.2026 die CI rot gemacht, weil der Coverage-Provider exakt gepinnt ist. Das
ist der bereits einmal bezahlte Beleg dafür, dass dieser Baum nicht en bloc
angehoben werden kann.

Dazu kommt der Zeitpunkt: die anstehende Datenquellen-Migration fasst den
Abhängigkeitsbaum ohnehin an. Ihn jetzt umzubauen und dort ein zweites Mal
bedeutet, zwei Bewegungen zu bezahlen und im Fehlerfall nicht zuordnen zu
können, welche davon den Regress verursacht hat.

**Was diese Entscheidung ausdrücklich nicht behauptet:** Sie sagt **nicht**, dass
die 14 High-Befunde harmlos sind. Sie sagt, dass sie zu diesem Zeitpunkt nicht
blind behoben werden. Die Befunde bleiben offen, gezählt und im
Assumption-Ledger als Vorbehalt geführt.

Damit der Schwellwert nicht als stille Lockerung stehen bleibt, ist der
Dependency-Audit ab sofort mit Rot- und Grün-Fall in `state/gates.md` geführt.
Der Rot-Fall ist mit einem echten Gegentest belegt
(`npm audit --omit=dev --audit-level=high` → Exit 1), nicht mit einer Annahme.

**Revidieren, wenn:** ein Befund im Produktionsbaum (`--omit=dev`) den Rang
`critical` erreicht, **oder** die Datenquellen-Migration den Abhängigkeitsbaum
ohnehin anfasst — dann fällt der Sammelbump mit einer Bewegung zusammen, die
ohnehin geprüft werden muss. Vorbedingung für Option 1 in beiden Fällen: eine
E2E-Abdeckung des Kaufpfads, und der Coverage-Provider wird im selben Schritt
wie `vitest` angehoben.

---

## Nachtrag, 29.10.2026 — die Revisionsbedingung ist eingetreten

`[Fakt]` Der CI-Lauf von PR #8 (Job 123036704469) meldete im Produktionsbaum
**zwei kritische Befunde**: `@sentry/nextjs` (Middleware-Bypass bei Nutzung der
Tunnel-Route, GHSA-mchm-gjx6-7h55) und `next` mit vier Advisories, darunter eine
unauthentifizierte Remote-Code-Ausführung in der Image-Optimization-API
(GHSA-2464-fhr4-w9xw) sowie zwei Cache-Poisoning-Befunde, die **ausdrücklich
selbst gehostete Anwendungen** nennen (GHSA-4jqv-mc3x-m676,
GHSA-mcj8-r9mp-w47p). Damit ist die erste Revisionsbedingung dieser ADR erfüllt,
wörtlich: „ein Befund im Produktionsbaum (`--omit=dev`) erreicht den Rang
`critical`".

`[Fakt]` Die Lage hat sich **ohne Änderung am Lockfile** verschoben. Am
15.10.2026 ergab dieselbe Messung 54 Befunde mit 14 high und keinem kritischen;
am 28.10.2026 waren es 67 mit 26 high und 2 critical. Die Advisory-Datenbank ist
weitergelaufen, nicht der Abhängigkeitsbaum.

**Was getan wurde — und was ausdrücklich nicht.** `[Fakt]` Behoben durch zwei
**gezielte** Aktualisierungen: `next` von 15.5.25 auf 15.5.28 und
`@sentry/nextjs` von 10.43.0 auf 10.75.2. Beide Ziele liegen **innerhalb** der
schon deklarierten Bereiche `^15.5.25` und `^10.43.0`; es war also eine
Lockfile-Aktualisierung, kein Versionssprung und keine Migration.
`[Fakt]` **Nicht** ausgeführt wurde `npm audit fix --force`, das `wagmi@3.7.9`
als Breaking Change und `next` auf 16.x gehoben hätte. `[Fakt]` **Nicht**
geändert wurde der Schwellwert des Gates; `critical` bleibt die Grenze.

`[Schlussfolgerung]` Die Option-1-Vorbedingung dieser ADR — eine E2E-Abdeckung
des Kaufpfads vor einem Sammelbump — war hier nicht einschlägig, weil kein
Sammelbump stattfand. Sie gilt unverändert für den noch offenen Rest.

**Eine Fehldiagnose auf dem Weg, als Warnung festgehalten.** `[Fakt]`
`npm audit` fasst die betroffenen Bereiche über alle Advisories eines Pakets
zusammen und meldete für `next` den Bereich `9.3.4-canary.0 - 16.3.0-preview.10`;
`npm view next version` nennt zusätzlich die global neueste Version (16.4.3).
Aus beidem zusammen entstand zunächst die Diagnose „der Fix verlangt einen
Major-Sprung auf 16". `[Fakt]` Pro Advisory betrachtet ist die höchste
verwundbare Version `15.5.27`, behoben also in `15.5.28`.
`[Schlussfolgerung]` Die zusammengefasste Bereichsangabe von `npm audit` ist
kein Hinweis darauf, welcher Sprung nötig ist. Wer sie so liest, plant eine
Migration, wo eine Patch-Version genügt. Die verwertbare Angabe steht je
Advisory in `via[].range` der JSON-Ausgabe.

**Was offen bleibt:** `[Fakt]` 53 Befunde im Produktionsbaum, davon **25 high**
und keiner kritisch. Die Zurückstellung dieser ADR beruhte auf **14** high; die
Zahl hat sich seither fast verdoppelt, ohne Zutun. Der prominenteste Befund ist
`sharp` mit geerbten libvips-CVEs (GHSA-f88m-g3jw-g9cj) — also genau der Pfad,
der die Bildoptimierung auf dem VPS fährt. `[Schlussfolgerung]` Die zweite
Revisionsbedingung („die Datenquellen-Migration fasst den Abhängigkeitsbaum
ohnehin an") ist weiterhin der vorgesehene Anlass für den Sammelbump. Dieser
Nachtrag erledigt die kritischen Befunde, nicht die Zurückstellung.

---

## Nachtrag, 04.12.2026 — gezielter `sharp`-Bump, Zurückstellung bleibt

**Anlass.** `[Fakt]` Triage der Dependabot-Meldungen am 04.12.2026 (167 offen,
davon 2 critical nur in Dev-Werkzeugen). `npm audit --omit=dev`: 52 Befunde,
0 critical, 28 high. Das Gate ist grün; eine Revisionsbedingung dieser ADR ist
**nicht** eingetreten. Der Nachtrag ist eine bewusste, von Niklas am
04.12.2026 entschiedene Ausnahme für genau ein Paket.

**Warum `sharp` und nur `sharp`.** `[Fakt]` `sharp` dekodiert fremde
NFT-Bilder an zwei Stellen: `src/app/api/nft/image/[hash]/route.ts`
(`compressImage`, Bild vom IPFS-Gateway) und
`src/services/nft-sync/image-enrichment-sync.ts` (Worker). Dazu nutzt die
Next-Bildoptimierung (`/_next/image`) ein eigenes `sharp`. Die drei
High-Befunde (libvips, libheif, librsvg) sind ab 0.35.5 behoben.
`[Schlussfolgerung]` Das ist der einzige High-Befund, bei dem
Angreifer-kontrollierte Eingabe ohne Umweg durch eigenen Code in den
verwundbaren Teil läuft. Die übrigen High-Befunde hängen überwiegend an den
Wallet-Connectors von `wagmi` 2 und verlangen `wagmi` 3. Dafür gilt die
Vorbedingung dieser ADR (E2E-Abdeckung des Kaufpfads) unverändert.

**Was getan wurde.** `[Fakt]` `sharp` `^0.33.5` → `^0.35.6` (0.x-Sprung, also
Breaking). Lockfile ändert nur `sharp`, `@img/*`, `@emnapi/runtime`, `semver`
(Abhängigkeiten von `sharp`) und entfernt `color`/`color-string`/
`simple-swizzle`/`is-arrayish`. `[Fakt]` `next` 15.5.28 deklariert
`sharp: "^0.34.3 || ^0.35.5"`; das bisher verschachtelte
`next/node_modules/sharp` 0.34.5 entfällt, Next nutzt jetzt dasselbe 0.35.6
(`npm ls sharp`: „sharp@0.35.6 deduped"). Damit ist auch `/_next/image`
abgedeckt.

**Ein Bruch, der still gewesen wäre.** `[Fakt]` sharp 0.35 hat die
Positionsform `sharpen(sigma, flat, jagged)` entfernt. Zur Laufzeit wirft sie
**nicht**, sondern fällt auf das Standard-Schärfen zurück
(`sharpenSigma = -1`). Gefangen hat das nur `tsc`. Die Bildroute nutzt jetzt
die Objektform mit denselben Werten (`sigma 1.1, m1 1.0, m2 2.0`). Neuer Test
`src/services/nft-sync/sharp-contract.test.ts` dekodiert und kodiert echt mit
den Optionen von Route und Worker und hält die Mindestversion 0.35.5 fest.

**Was ausdrücklich nicht getan wurde.** Kein `npm audit fix`, keine
Overrides, kein Bump von `next`, `wagmi`, `viem`, `vitest`; der Schwellwert
`critical` bleibt.

**Was offen bleibt.** `[Fakt]` `npm audit --omit=dev` nach dem Bump:
51 Befunde, 0 critical, 27 high, 23 moderate, 1 low. Triage und
Folgezuschnitt (`next` 15.5.29, `wagmi` 3, Dev-Baum):
Challenge-Datei `security/challenge-security-meldungen.md` im Projektordner.

### Ergänzung, 06.12.2026 — Dependabot-Lockfile-Bumps im selben Schritt

`[Fakt]` Zusammen mit `sharp` werden sechs von Dependabot vorgeschlagene
Aktualisierungen übernommen (PRs #25, #28–#32): `form-data` 4.0.6,
`@babel/core` 7.29.17, `undici` 7.30.5 (dev), `hono` 4.13.23, `vite` 7.3.8 (dev),
`axios` 1.22.0. `[Fakt]` Alle sind transitiv und liegen **innerhalb** der
Bereiche ihrer Elternpakete: `package.json` ändert sich dafür nicht, es gibt
keine Overrides, und `npm install` reproduziert den Stand aus dem Lockfile.
`[Schlussfolgerung]` Damit trifft der Einwand gegen Option 2 („Overrides an
den Auflösungsregeln vorbei“) auf diese sechs nicht zu. Kein Hauptversionssprung,
`vite` bleibt auf 7.

`[Fakt]` Nicht übernommen: #26 (`vitest` samt Coverage-Provider, berührt den
Testrahmen) und #27 (`next`/`postcss`, CI rot).

`[Fakt]` Messung danach: `npm audit --omit=dev` 46 Befunde (24 high,
0 critical), vorher 52 (28 high). `npm run check` und `npm run build` Exit 0.
`[Schlussfolgerung]` Von den 167 offenen Dependabot-Meldungen betreffen 109
die angehobenen Pakete. Der Rest hängt überwiegend am `wagmi`-2-Connector-Baum;
dafür gilt die Vorbedingung dieser ADR (E2E-Abdeckung des Kaufpfads) unverändert.

### Ergänzung, 06.12.2026 (zweite Runde) — vitest samt Coverage-Pin, next-Patch

`[Fakt]` Nach dem Merge von #38 hat Dependabot neu zugeschnitten. Übernommen werden
#39 (`zod` ^4.6.7, direkt, Minor), #40 (`lodash` 4.18.1), #41
(`postcss-selector-parser` 6.1.6), #42 (`cross-spawn` 7.1.2, dev), #43 (`vitest`,
`@vitest/ui` und `@vitest/coverage-v8` gemeinsam auf 4.1.12) und #46 (`next`
15.5.29, Patch im deklarierten Bereich).

`[Fakt]` Der Coverage-Provider bleibt **exakt** gepinnt (`4.1.12`, ohne Caret) und
wird im selben Schritt wie `vitest` angehoben. Damit ist die Vorbedingung dieser ADR
für den vitest-Bump erfüllt. `npm run test:coverage` Exit 0.

`[Fakt]` Nicht übernommen: #44 (`wagmi` 3 + `viem`, CI rot; Vorbedingung
E2E-Abdeckung des Kaufpfads gilt unverändert) und #45 (`@vitest/ui` 5, widerspricht
dem gemeinsamen vitest-4-Stand aus #43).

`[Fakt]` Messung danach: `npm audit` gesamt 0 critical (vorher 2, beide dev),
`npm audit --omit=dev` 44 Befunde (23 high, 0 critical), vorher 46 (24 high).
`npm run check` und `npm run build` Exit 0.

---

## Nachtrag, 14.12.2026 — Revisionsbedingung erneut eingetreten: `mongodb` 6 → 7

**Anlass.** `[Fakt]` Seit 12.12.2026 ist der CI-Schritt „Dependency audit"
auf `main` und auf PR #58 rot. Ursache ist **ein** kritischer Befund im
Produktionsbaum, `mongodb` 6.21.0 (GHSA-qmhq-mh7j-xr7c: die SRV-Auflösung
prüft die zurückgelieferten Hosts nicht ausreichend, Datenbankverkehr kann
an eine fremde Domain umgeleitet werden; verwundbar `>=3.3.3 <7.8.0`).
Dazu kommen GHSA-77w5-j825-v4qm (high, `>=6.11.0 <6.22.0`) und
GHSA-c5cf-gf4q-92vj (moderate, `>=6.7.0 <7.9.0`). Wie am 29.10.2026 hat
sich die Lage ohne Änderung am Lockfile verschoben. Damit ist die erste
Revisionsbedingung dieser ADR erneut erfüllt.

`[Schlussfolgerung]` Anders als bei `next` im Oktober gibt es hier **keinen**
Patch innerhalb der deklarierten Hauptversion: für den kritischen Befund
existiert kein 6.x-Fix. Die kleinste Version, die alle drei Befunde behebt,
ist 7.9.0. Der Sprung ist also ein Hauptversionssprung und von Niklas am
14.12.2026 freigegeben.

`[Fakt]` Relevanz für dieses Repo: `src/lib/mongodb.ts` verbindet über
`MONGODB_URI` im Format `mongodb+srv://` (siehe
`docs/environment/ENV_VARIABLES.md`), also genau über den Pfad des
kritischen Befunds.

**Was getan wurde.** `[Fakt]` `mongodb` `^6.19.0` → `^7.9.0` (Dependabot
PR #57). Lockfile: `mongodb` 7.9.0, `bson` 7.3.4,
`mongodb-connection-string-url` 7.0.3. Keine Overrides, kein weiteres
Paket.

**Bruchstellen von Treiber 7, gegen die Nutzung im Repo geprüft.**
`[Fakt]` Abgeglichen mit dem offiziellen Upgrade-Leitfaden
(mongodb.com/docs/drivers/node/current/reference/upgrade/):

- Node 16/18 entfallen, `engines` des Treibers `>=20.19.0`. `[Fakt, entlastend]`
  `.nvmrc` 20.19.0, `package.json` `engines` `>=20.19.0`, CI Node 20,
  Dockerfile `node:22`, `nixpacks.toml` `nodejs_20`.
- Server ab 4.4 (seit Treiber 7.6). `[Annahme]` Atlas-Cluster liegt darüber.
- Entfernt: `useNewUrlParser`, `useUnifiedTopology`, `autoIndexId`,
  `FindOptions<T>`-Generic, `beta`-Namespace, Cursor-`transform`,
  `MONGODB-CR`, URI-Credentials für `MONGODB-AWS`, `ClientSession.transaction`,
  `CancellationToken` u. a. `[Fakt, entlastend]` Keine Fundstelle in
  `src/` oder `scripts/` (grep, 14.12.2026). `tsc` deckt `src/` ab;
  `scripts/` ist in `tsconfig.json` ausgeschlossen und wurde nur per grep
  geprüft — dort wird nur `MongoClient`/`ObjectId` in Grundform genutzt.
- Cursor-Standard `batchSize: 1000` entfällt. `[Schlussfolgerung]` Betrifft
  nur die Paketgröße beim Nachladen großer Cursor, nicht das Ergebnis.
- `MongoClientOptions` in `src/lib/mongodb.ts` (`retryWrites`, `retryReads`,
  Pool-Größen, Timeouts) bestehen in 7.x unverändert. `[Fakt]` `tsc` grün.

**Messung.** `[Fakt]` `npm run check` Exit 0 (480 Tests). CI-Job `check`
auf PR #57 grün (enthält Audit und Build).
`npm audit --omit=dev`: vorher 48 Befunde (1 critical, 23 high,
24 moderate), danach 47 (0 critical, 23 high, 24 moderate).

**Grenze des Nachweises.** `[Fakt]` Die Unit-Tests nutzen eine
Fake-Collection (`src/lib/db/__fixtures__/fake-mongo-collection.ts`) und
berühren den echten Treiber nicht. Grüne Tests belegen hier Typen und
Logik, nicht Verbindung und Wire-Protokoll. Den Verbindungsnachweis
liefert ein Smoke-Test gegen die echte Datenbank über `mongodb+srv://`
(vor dem Merge lokal, nach dem Deployment über Worker-Start und eine
lesende API-Route).

**Was ausdrücklich nicht getan wurde.** Kein `npm audit fix`, kein Bump
von `next`, `wagmi`, `viem`; der Schwellwert `critical` bleibt. Die
Zurückstellung des Sammelbumps gilt unverändert.

## Nachtrag, 16.12.2026 — `wagmi`, `viem`, RainbowKit nur mit grünem Kaufpfad-E2E

**Regel.** Ein Pull Request, der `wagmi`, `viem` oder
`@rainbow-me/rainbowkit` bewegt (auch transitiv über das Lockfile), wird nur
gemergt, wenn der Job `e2e-kaufpfad` auf diesem PR grün ist. Bei
Dependabot-PRs gilt ein grüner manueller Lauf auf dem Branch (Actions → CI →
„Run workflow"), verlinkt im PR. Übersprungen zählt nicht als grün.

**Warum.** `[Fakt]` Die Unit-Tests mocken `wagmi` vollständig
(z. B. `src/hooks/marketplace/marketplace-write-guard.test.ts`). Ob Wallet,
Chain-Prüfung und Kauf mit einer neuen Version noch zusammenspielen, zeigt nur
die Suite unter `tests/e2e/kaufpfad/`. `[Fakt]` Genau diese Stelle hat sich
schon als fehleranfällig gezeigt: Ohne `chainId` hat viem die Chain der Wallet
nicht geprüft (PR #65, #66).

**Grenzen der Suite.** Ein grüner Lauf belegt nur, was sie prüft:
- Die Content Security Policy der App ist im Testbrowser aufgehoben
  (`bypassCSP`), weil sie anvil über `http` sperren würde. Ob die CSP in
  Produktion eine Anfrage blockiert, prüft die Suite nicht.
- Der Login per Signatur (Nutzer-Session) wird nicht geprüft; die
  Nutzer-APIs sind durch Fixtures ersetzt.
- Nur „Buy Now" für ein ERC-721-Listing in ETH. Kein Warenkorb, kein Swap,
  keine ERC20-Währung, kein ERC-1155, keine mobile Ansicht.
- Alle Server-APIs (`/api/**`) und die fremden Hosts in `ALLOWED_FOREIGN_HOSTS`
  (Kurs-API, RPC für Mainnet und Polygon) sind durch feste Antworten ersetzt.
  Die Suite prüft die Oberfläche und die Kette, nicht den Server.
- Der Fork steht auf einem festen Block. Was nach diesem Block auf Sepolia
  geändert wurde (z. B. ein Diamond Cut), sieht die Suite erst nach einem
  bewussten Wechsel des Blocks in `tests/e2e/kaufpfad/fork-config.ts`.

**Was ausdrücklich nicht getan wurde.** `e2e-kaufpfad` ist kein Required
Check; das Ruleset für `main` bleibt unverändert, bis über K-E2 entschieden
ist. Kein Bump von `wagmi`, `viem` oder RainbowKit.

## Nachtrag, 16.12.2026 — wagmi 3 zurückgestellt (K-E3)

**Entscheidung.** Niklas, 16.12.2026: Das Projekt bleibt bei `wagmi` 2 und
RainbowKit 2. Kein Wechsel auf `wagmi` 3, kein Wechsel zu Reown AppKit.

**Begründung.**
- `[Fakt]` npm am 16.12.2026: `@rainbow-me/rainbowkit` steht auf 2.2.11 mit
  Peer `wagmi ^2.9.0`. `wagmi` 3 (aktuell 3.7.12) lässt sich mit RainbowKit
  nicht installieren, ohne die Peer-Abhängigkeit zu brechen.
- `[Fakt]` 78 Dateien unter `src/` importieren aus `wagmi`, 4 aus RainbowKit.
  Teuer ist die Hook-Migration auf `wagmi` 3, nicht der Tausch des Modals.
- `[Fakt]` Dependabot-Alerts am 16.12.2026: 24 high, 26 medium, 0 critical.
  Der CI-Audit (`--audit-level=critical`) ist grün. Es gibt keinen
  Sicherheitsgrund, der den Wechsel jetzt erzwingt. PR #44 ist geschlossen.
- `[Schlussfolgerung]` Der Wechsel trägt nichts zur Fertigstellung bei und
  kostet eine Migration quer durch die App.

**Verworfene Optionen.**
- `wagmi` 3 mit Reown AppKit: neuer Anbieter mit eigener Projekt-ID und
  Bindung. `[Fakt]` `@reown/appkit-adapter-wagmi` 2.0.0 (Peer
  `wagmi >=3.0.0`) war am Tag der Entscheidung einen Tag alt.
- Eigene Connect-UI auf `wagmi` 3: Wallet-Auswahl, WalletConnect, Fehler- und
  Mobil-Zustände selbst bauen. Viel Code ohne Mehrwert für die Fertigstellung.

**Revisionsbedingungen.** Eine reicht, um neu zu entscheiden:
1. RainbowKit veröffentlicht eine Version mit `wagmi` 3 als Peer.
2. Im `wagmi`-2-/`viem`-2-Baum wird eine kritische Sicherheitslücke gemeldet.
3. `wagmi` 2 bekommt keine Sicherheits-Updates mehr.
4. Stichtag 31.03.2027: dann ohnehin neu entscheiden. Vorschlag für diesen
   Fall: eigene schlanke Connect-UI auf `wagmi` 3.

Für jeden Wechsel gilt weiter der Nachtrag oben: Merge nur mit grünem
`e2e-kaufpfad`.

**Dependabot.** `.github/dependabot.yml` (neu) ignoriert Major-Updates von
`wagmi`, `@wagmi/*` und `@rainbow-me/rainbowkit`, damit keine PRs entstehen,
die nie gemergt werden können. `open-pull-requests-limit: 0` schaltet die
Versions-Updates ab; die Datei wirkt damit nur auf Sicherheits-Updates, wie
bisher ohne Datei. Belegt in der GitHub-Doku (16.12.2026 nachgelesen):
- `[Fakt]` „Customizing pull requests for Dependabot security updates": Mit
  `open-pull-requests-limit: 0` gelten die Einstellungen nur für
  Sicherheits-Updates, Versions-Updates sind aus.
- `[Fakt]` „Dependabot options reference", Abschnitt `ignore`: als gültig für
  Version- **und** Sicherheits-Updates markiert. Die Einschränkung
  „nur Versions-Updates" steht dort nur bei `update-types` unter `allow`,
  nicht unter `ignore`.
- `[Fakt]` Dieselbe Referenz, `open-pull-requests-limit`:
  Sicherheits-PRs haben ein eigenes, festes Limit von 10 offenen PRs, das
  sich über diese Option nicht ändern lässt.

**Folge.** Die Ignore-Regel unterdrückt auch Sicherheits-PRs, die eine dieser
Majors bräuchten. Die Alerts dazu bleiben im Security-Tab sichtbar; ein
kritischer Alert ist Revisionsbedingung 2. `[Annahme]` Ob Dependabot einen
Sicherheits-PR für ein anderes Paket mit zurückhält, wenn er nur zusammen
mit einem `wagmi`-Major lösbar wäre (wie PR #44: `ws`, `viem`, `wagmi`), ist
nicht geprüft; die Alerts bleiben in jedem Fall sichtbar.

**Was ausdrücklich nicht getan wurde.** Kein Bump von `wagmi`, `viem` oder
RainbowKit, kein App-Code, keine weiteren Dependabot-Einstellungen.
