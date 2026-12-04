SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Branch
`feat/plattform-anbindung-a4c-1` vom aktuellen `main` anlegen. Danach
`npm run check` laufen lassen (erwartet: Exit 0). Ist er rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: a4c-1-registrierung-abgleich

GOAL:
Jede Collection der Diamond-Whitelist wird an der NFT Data Platform registriert
(`POST /api/v1/refresh/collection`, Ops-Client), und zwar mit genau **einem**
Plattform-Auftrag je Aufnahme in die Whitelist. Angestoßen wird das durch einen
Abgleich beim Start der Hintergrunddienste und danach im festen Takt. Prüfbar an
Unit-Tests mit eingespeister Whitelist-Lesung, Transport und Store:
- neue Adresse → ein Aufruf, Eintrag `registration_requested` mit `lastJobId`;
- nächster Lauf, Plattform meldet `queued`/`running` → Eintrag bleibt
  `registration_requested`; meldet sie `done` → `registered` (Korrektur beim Bau:
  die Plattform meldet BullMQ-`completed` als `done`, `mapBullMqStateToJobStatus`);
- Lauf ohne Änderung bei `registered` → **kein** Aufruf;
- zwei gleichzeitige Läufe (Worker und Admin-Pfad) → ein Aufruf je Eintrag (Lease);
- 429, 503, Timeout, Netzfehler oder `null` aus `queueCollectionRefresh` → Eintrag
  bleibt in seinem Zustand, `attempts` +1, `lastError` gesetzt, nächster Versuch
  erst nach `nextAttemptAt` (exponentieller Backoff mit Obergrenze);
- Höchstzahl an Versuchen erreicht → `registration_failed`, `logger.error`, keine
  weiteren automatischen Versuche;
- `409 collection_disabled` → `reactivation_required`, `logger.warn`, keine
  weiteren automatischen Versuche;
- Adresse verschwindet nach `registration_requested` oder `registered` →
  `pending_deregistration`, **kein** Plattform-Aufruf;
- Adresse verschwindet vorher → `withdrawn`; erneute Aufnahme →
  `pending_registration`;
- Whitelist-Lesung wirft → Lauf übersprungen, nichts geändert, `logger.error`;
- leere Liste, während mindestens ein Eintrag `registration_requested` oder
  `registered` ist → keine Entfernung angewendet, `logger.error`;
- `npm run check` endet mit Exit 0.

V-Abdeckung: V63 (Registrierung), V33 (registriert wird nur, was auf der Whitelist
steht). Die Admin-Ansicht ist A4c-2.

CONTEXT:
- [Fakt] P9 ist am 04.12.2026 entschieden: Abgleich im Worker, nicht Event-Listener.
  Begründung und Teilung A4c-1/A4c-2 in `state/plan-v2-plattform-integration.md`,
  A4c, Nachtrag 04.12.2026.
- [Fakt] Schema laut `docs/adr/0003-plattform-registrierungszustand.md`:
  Collection `platform_collection_registrations`, ein Dokument je
  `{chainId, contractAddress}`, Zustände und Felder dort.
- [Fakt] `queueCollectionRefresh` (`src/lib/nft-data-platform/write.ts`) ist der
  einzige Ops-Aufruf. Es prüft selbst `isCollectionWhitelisted` gegen den
  prozesslokalen Zwischenspeicher (Frist 60 s) und gibt bei Ablehnung `null`
  zurück, ohne Wurf.
  [Schlussfolgerung] Eine eben aufgenommene Collection würde gegen einen veralteten
  Zwischenspeicher still abgelehnt. Deshalb vor dem Registrieren
  `invalidateWhitelistCache()` aufrufen, und `null` zählt als Fehlschlag.
- [Fakt] `getWhitelistedCollections` (`src/services/blockchain/collection-whitelist.ts`)
  wirft nie. Scheitert die Lesung, liefert es den alten Stand oder die leere Menge.
  `readWhitelistFromChain` ist privat.
  [Schlussfolgerung] Für den Filter ist das richtig, für den Abgleich nicht: Eine
  gescheiterte Lesung sähe aus wie „alle Collections entfernt".
- [Fakt, Plattform `cea0ea4`] `POST /api/v1/refresh/collection` verlangt den Scope
  `refresh:collection` und ist idempotent. Die Job-ID ist deterministisch
  (`buildIdempotencyKey`, `packages/queue/src/index.ts`). Ein vorhandener Auftrag in
  `queued`, `running` oder `completed` wird nicht neu angelegt, sondern mit seinem
  Zustand zurückgemeldet. Ein `failed`-Auftrag wird neu eingereiht. Abgeschlossene
  Aufträge bleiben bis zu 500 Stück abrufbar (`removeOnComplete: 500`).
  [Schlussfolgerung] Nachfragen mit demselben Aufruf erzeugt keinen zweiten
  Auftrag. So erfährt der Abgleich das Ergebnis, ohne dass es eine Job-Route bräuchte.
- [Fakt, Plattform `cea0ea4`] Ein HTTP-2xx heißt nur „angenommen". Der Auftrag kann
  im Plattform-Worker noch scheitern (kein Bytecode, Standard nicht erkennbar,
  `ensureCollectionRegistration` in `apps/worker/src/jobs/processors.ts`).
  [Schlussfolgerung] Deshalb gibt es die beiden Zustände `registration_requested`
  und `registered`, nicht nur einen.
- [Fakt, Plattform `cea0ea4`] Ist die Collection dort `disabled`, antworten die
  Refresh-Routen mit `409 collection_disabled`
  (`apps/web/src/lib/collection-status-guard.ts`). Eine noch unbekannte Collection
  passiert den Guard. Reaktivieren geht nur über
  `POST /api/v1/collections/:chainId/:contractAddress/status` mit dem Scope
  `collections:write`. Das ist nicht Teil dieses Auftrags (E-A4c-1 offen).
- [Fakt] `normalizePlatformFailure` kennt `409 collection_disabled` nicht eigens
  (Plan v2, E5-Nachtrag).
- [Fakt] Hintergrunddienste starten über `src/lib/init-services.ts`, nicht bei
  `APP_RUNTIME_ROLE=web`. Muster für einen getakteten Dienst:
  `src/services/nft-sync/stats-sync.ts`.
- [Fakt] Chain-ID: `getChainConfig().chain.id`, wie in
  `src/app/api/marketplace/items/route.ts:254`. Die Whitelist ist einkettig
  (Entscheidung 29).
- [Schlussfolgerung] „Genau einmal" heißt: ein Plattform-Auftrag je Aufnahme.
  Wiederholte Aufrufe nach Fehlern oder zum Nachfragen sind erlaubt, solange sie
  keinen zweiten Auftrag anlegen.
- [Schlussfolgerung] Die Invalidierung im Worker erreicht den Web-Prozess nicht.
  Dort bleibt die Frist von 60 s. Das gehört in den Kopfkommentar.
- [Annahme] Ein Takt von 5 Minuten genügt, weil eine Freigabe über die MultiSig
  läuft und Minuten dort unkritisch sind.

SCOPE:
1. `src/services/blockchain/collection-whitelist.ts`: eine strikte Lesung
   `readWhitelistStrict(deps)` exportieren. Sie wirft bei einem Fehler,
   normalisiert die Adressen und nutzt keinen Zwischenspeicher. Das bestehende
   Verhalten bleibt unverändert. Die Notiz zur Frist im Kopfkommentar auf den neuen
   Stand bringen. Tests.
2. `src/lib/db/platform-registrations.ts` (neu): typisierte Zugriffe für das Schema
   aus ADR 0003, darunter eine atomare Übernahme mit Lease
   (`findOneAndUpdate`). Index in `src/lib/db/setup-indexes.ts`. Tests mit
   eingespeister Collection.
3. `src/services/nft-sync/platform-registration-sync.ts` (neu):
   `reconcilePlatformRegistrations(deps)` nach den Fällen im GOAL, exportiert, damit
   A4c-2 sie aus einer Admin-Route aufrufen kann. Takt aus
   `PLATFORM_REGISTRATION_SYNC_INTERVAL_MS` (Standard 300000), ein Lauf beim Start.
   Höchstzahl der Versuche aus `PLATFORM_REGISTRATION_MAX_ATTEMPTS` (Standard 10).
   Ereignisnamen im Log: `nft_data_platform_registration_*`.
4. Start und Stopp in `src/lib/init-services.ts` neben den anderen Sync-Diensten,
   nur wenn `isPlatformConfigured()`. Sonst einmal `info` und nicht starten.
5. Fehlerübersetzung: `409 collection_disabled` eigens erkennbar machen (A8-Tabelle
   ergänzen, Test).
6. Doku: `docs/database/README.md` (neue Collection),
   `docs/environment/ENV_VARIABLES.md` und die `.template`-Dateien (zwei neue
   optionale Variablen), Kopfkommentare nach `docs/kommentar-standard.md`.

NICHT:
- `src/services/marketplace/event-listener.ts`, `src/types/marketplace/contract-events.ts`
  und `src/hooks/marketplace/useMarketplaceEvents.ts` anfassen (P9).
- Eine Admin-Route oder Oberfläche bauen (A4c-2).
- Die Status-Route der Plattform aufrufen oder Collections dort abschalten oder
  reaktivieren (E-A4c-1 offen).
- A4b (Push-Kopplung von Discover und Refresh).
- `credentials` von `queueCollectionRefresh` ändern oder den Ops-Datensatz für
  etwas anderes nutzen.
- Neue Abhängigkeiten. Kein neues `any`.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde, Richtwert 3–4 Stunden.

OUTPUT:
- Die Dateien aus SCOPE im Arbeitsbaum, unkommittet.
- Kurzbericht: was geändert wurde, Zahl der neuen Tests, Exit-Code von
  `npm run check`, echte Blocker.
- Beim Stagen ausschließlich explizite Pfade, nie `-A` oder `.`.
- Kein Commit ohne Freigabe. Für den Commit den Skill `git-flow` nutzen.

ESCALATE:
- Die Lease lässt sich ohne Transaktion oder Replica-Set nicht atomar bauen → anhalten.
- Ein Test verlangt eine Änderung am Event-Listener oder am Listing-Pfad → anhalten.
- Der Prüfstand der Plattform weicht im Verhalten von `refresh/collection` von den
  CONTEXT-Zeilen ab → anhalten, nicht anpassen.
- `npm run check` wird rot aus Gründen außerhalb des Scopes → anhalten, nicht durch
  `any` grün machen.

FOLGT:
`a4c-2-admin-registrierungsansicht` (Liste mit Zuständen, „als gemeldet markieren",
„Abgleich jetzt", leer/ladend/Fehler), danach A10-1b: Protokoll ergänzen, Lauf in
der Alpha. Offen und von diesem Auftrag unberührt: E-A4c-1 (Wolfgang), V62 für die
Abnahme in A10-1b.
