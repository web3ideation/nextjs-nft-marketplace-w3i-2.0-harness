SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen, Branch muss
`feat/plattform-anbindung-a11b` sein, abgezweigt vom aktuellen `main`
(A11a ist seit PR #16 gemergt). Fehlen `src/lib/nft-data-platform/mappers/marketplace-items.ts`,
die Option `maxAttempts` in `client.ts` oder die Funktion `overlayPageFromPlatform` in
`src/app/api/marketplace/items/route.ts`, anhalten und melden. Danach `npm run check` laufen
lassen (erwartet: Exit 0). Ist er rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: a11b-items-schutz

GOAL:
Die Überlagerung aus A11a schützt die Plattform und das gemeinsame `alpha-read`-Budget, und
der Antwort-Cache der Standardansicht fällt nicht mehr wegen einer einzelnen Karte aus.
Prüfbar an:
- **Bekannter Befund aus A11a (Pflicht):** ein Token auf Seite 1, das die Plattform dauerhaft
  mit `failed` beantwortet, verhindert **nicht** mehr das Schreiben des Antwort-Caches der
  Standardansicht. Die Antwort wird mit `staleWarning: true` gecacht, und innerhalb der Pause
  geht für dieses Token **kein** weiterer `discoverTokens`-Aufruf raus.
- Derselbe Seiteninhalt unter anderer Sortierung erzeugt **keinen** zweiten Discover
  innerhalb von 30 s.
- Bei gesetztem Ausfall-Merker geht **kein** Plattformaufruf raus.
- Eine Ablehnung durch unseren Whitelist-Filter wird **nicht** pausiert.
- `npm run check` endet mit Exit 0.

**Mit A11b ist A11 ausgeliefert** (Flag-Umschalten selbst ist A10, nicht dieses Paket).

V-Abdeckung: V22 (Budget), V32 (Rückfallweg), V34 (Auslastung).

CONTEXT:
- [Fakt] Maßgeblich ist `state/plan-v2-a11-marketplace-items.md`, Abschnitte 4–7 und 12.
  Befunde: `state/advisor-findings-a11-marketplace-items.md`, Nr. 1, 3, 4, 5, 12, und
  `state/advisor-findings-a11-marketplace-items-pass2.md`, Befund 4.
- [Fakt] Gemergter Stand A11a (`main`, PR #16): Die Überlagerung steckt in
  `overlayPageFromPlatform` in `route.ts` (~Z. 184–270). Sie bildet Schlüssel über
  `buildItemKey`, dedupliziert über `seen`, zählt Karten ohne lesbare Identität **oder** mit
  abweichender `chainId` als `skipped` (ohne Schlüssel, `keyByIndex` = `null`) und ruft
  `buildItemOverlayMap([...seen], response.items)`. Rückgabe heute:
  `{ items, dataSource, staleWarning }`.
- [Fakt] **Der bekannte Befund.** `staleWarning` ist heute `notOverlaid.length > 0 || skipped > 0`
  (~Z. 259), und der Antwort-Cache wird nur bei `isDefaultBrowseQuery && !staleWarning`
  geschrieben (~Z. 986). [Schlussfolgerung] Ein Token auf Seite 1, das dauerhaft `failed`
  liefert, setzt bei jedem Aufruf `staleWarning`; die Standardansicht wird nie gecacht, und
  jede Anfrage löst einen Discover aus, der auf der Plattform den Job neu einreiht (siehe
  nächste Zeile). Dieselbe Wirkung hat eine Karte ohne lesbare Identität (`skipped`) — die
  wird nie angefragt und kann deshalb auch nicht pausiert werden.
- [Fakt] Discover reiht für unbekannte Token einen `refresh-token`-Job mit `forceMetadata: true`
  ein; ein `failed`-Job und wegen `forceMetadata` auch ein `completed`-Job werden bei **jedem**
  Aufruf neu eingereiht (Plattform `packages/queue/src/index.ts`,
  `shouldReenqueueExistingJob`, Prüfstand `cea0ea4`). Deaktivierte Collections liefern je
  Eintrag `failed` mit Meldung und reihen nichts ein.
- [Fakt] `dataSource` ist heute **kein** Fehlermerkmal: `'local-fallback'` kommt sowohl aus dem
  `catch` (~Z. 269) als auch aus dem Fall „alle Karten übersprungen, kein Aufruf" (~Z. 232).
  [Schlussfolgerung] Wer die Cache-Regel an `dataSource` oder an `staleWarning` hängt, baut den
  Befund in anderer Form wieder ein.
- [Fakt] `src/lib/redis/shared-cache.ts` hat `getSharedCacheValue<T>(key)`,
  `setSharedCacheValue<T>(key, value, ttlSeconds)` und `deleteSharedCacheValue(key)`. Kein
  `mget`, kein `NX`; jeder Redis-Fehler wird verschluckt, Rückfall auf eine Prozess-`Map`.
  [Schlussfolgerung] Kein Fehlerpfad, den man abfangen könnte; **kein** `logger.warn` für
  „Cache-Ausfall" bauen. Ohne Redis wirkt jede Drosselung je Prozess — akzeptiert.
- [Fakt] `setSharedCacheValue` ruft `redis.set(key, value, 'EX', ttlSeconds)` (~Z. 76). Eine
  nicht ganzzahlige TTL scheitert dort, der Fehler wird verschluckt. Der lokale Fallback ruft
  bei jedem `get` `cleanupLocalCache()` auf (Scan über bis zu 5000 Einträge).
- [Fakt] `discoverTokens` (`write.ts` ~Z. 299) filtert vor dem HTTP-Aufruf über
  `partitionByWhitelist`; abgelehnte Identitäten kommen über `rejectedItem` (~Z. 175) als
  `failed` mit `NOT_WHITELISTED_MESSAGE` zurück. Sind alle abgelehnt, geht keine HTTP-Anfrage
  raus. [Schlussfolgerung] Würde man „alles ohne `ready`" pausieren, vergiftete ein
  vorübergehender Whitelist-Lesefehler (leere Menge, `collection-whitelist.ts:~220-236`)
  **alle** Identitäten zehn Minuten lang.
- [Fakt] Fehlerklassen und `allowLocalFallback`: `src/lib/nft-data-platform/view-state.ts`
  (`translatePlatformError`).
- [Fakt] Die Route setzt `Cache-Control: public, s-maxage=10, stale-while-revalidate=30` an
  **zwei** Stellen: Treffer (~Z. 366) und Miss (~Z. 1011). Antwort-Cache:
  `MARKETPLACE_DEFAULT_RESPONSE_CACHE_KEY = 'marketplace:items:default-response:v2'` (~Z. 81),
  15 s. `route.test.ts` führt denselben Schlüssel als `DEFAULT_CACHE_KEY` (~Z. 62).
- [Fakt] `route.test.ts` ersetzt `shared-cache` durch zwei `vi.fn()`, die `undefined`
  liefern. [Schlussfolgerung] „Zweiter Aufruf innerhalb der Pause" und „Merker gesetzt" sind
  damit nicht prüfbar; der Test braucht einen zustandsbehafteten Ersatz.
- [Fakt] Der vorläufige A11a-Test „cacht eine Antwort mit `staleWarning` nicht"
  (`route.test.ts` ~Z. 408) simuliert einen `PlatformUnavailableError`, also einen
  **Plattformfehler**. [Schlussfolgerung] Er bleibt unter der neuen Regel **richtig** und wird
  nicht ersetzt, sondern umbenannt und erweitert. Der Fall, der den Befund auslöst (einzelne
  Karte `failed`/`queued`), hat heute **keinen** Cache-Test.
- [Fakt, entlastend] Die Vorwärmung (`init-services.ts:55-60`) ruft die Route per HTTP auf
  und füllt den Cache mit überlagerten Werten. Nichts zu ändern.
- [Fakt] Die Route ist öffentlich; `apiHandler` begrenzt mit `LENIENT` (120/min) nach
  Route + IP + User-Agent — umgehbar. **Nicht** Gegenstand dieses Pakets.
- [Annahme] 30 s Überlagerungs-Cache sind für die Anzeige von Metadaten unkritisch. Nicht
  gemessen.
- [offene Frage] Hat die Produktion `REDIS_URL` gesetzt, wie viele Instanzen laufen, steht ein
  CDN vor der Route? Nicht vor dem Bau zu klären, aber vor A10 und im Ledger zu führen.

SCOPE:
1. `src/lib/nft-data-platform/write.ts`: `isRejectedByWhitelist(item)` exportieren. Erkennung
   an **einer** Stelle gebündelt (z. B. Vergleich mit `NOT_WHITELISTED_MESSAGE` innerhalb von
   `write.ts` oder ein nicht serialisiertes internes Kennzeichen) — **kein** Zeichenketten-
   Vergleich im Aufrufer. Die Antwortform von `discoverTokens` bleibt unverändert. Test in
   `write.test.ts`.
2. `src/lib/nft-data-platform/items-overlay-guard.ts` — neu, kapselt alles
   Zustandsbehaftete:
   - **Ausfall-Merker:** `isPlatformMarkedDown()` / `markPlatformDown()`, Schlüssel
     `platform:items-overlay:down`, TTL 60 s (benannte Konstante, begründet). Gesetzt bei
     **jedem gescheiterten Discover-Aufruf**, auch bei `PlatformResponseError` (Entscheidung
     vom 20.11.2026, zweiter Advisor-Pass Befund 4). Das `error`-Log bleibt.
   - **TTL in ganzen Sekunden:** Konstanten in Millisekunden, Umrechnung
     `Math.ceil(ms / 1000)` an einer Stelle, mit Test.
   - **Drosselung je Identität:** Schlüssel
     `platform:discover:pause:<chainId>:<adresse klein>:<tokenId>`, TTL
     `DISCOVER_RETRY_PAUSE_MS` (Startwert zehn Minuten, begründet). `filterPaused(keys)` und
     `markPaused(keys)`. Pausiert wird **nur**, was die **Plattform** mit `queued` oder
     `failed` beantwortet hat; Whitelist-Ablehnungen (`isRejectedByWhitelist`) und Einträge
     ohne Antwort **nicht**.
   - **Überlagerungs-Cache je Seitenmenge:** Schlüssel
     `platform:items-overlay:page:v1:<hash der sortierten Identitätsschlüssel>`, TTL 30 s
     (benannte Konstante). Wert: `overlays` und `notOverlaid` aus der Plattformantwort in
     JSON-tauglicher Form.
3. `src/app/api/marketplace/items/route.ts`, in `overlayPageFromPlatform`:
   - **Ergebnis bekommt ein ausdrückliches Merkmal** `platformFailed: boolean`.
     `true` **ausschließlich** im `catch` um den Aufruf und im Merker-Zweig nach einem
     Seitenmengen-Miss. `false` in allen anderen Fällen, ausdrücklich auch bei „alle Karten
     übersprungen" und bei einem Seitenmengen-Treffer trotz gesetztem Merker.
   - **Reihenfolge je Anfrage:** Tor (Flag, `platformOverlay`) → Identitäten bilden,
     deduplizieren, Chain filtern (wie A11a) → Seitenmengen-Cache (Treffer → **null** Aufrufe)
     → Ausfall-Merker gesetzt (→ **null** Aufrufe, lokal, `staleWarning: true`,
     `platformFailed: true`) → pausierte Identitäten abziehen → **ein** `discoverTokens`-Aufruf
     mit den Optionen aus A11a (entfällt, wenn alle pausiert sind) → Antwort in den
     Seitenmengen-Cache → `markPaused` für `queued`/`failed` der Plattform. Bei Fehler:
     `markPaused` **nicht**, aber `markPlatformDown`.
   - **`staleWarning`** = `notOverlaid.length > 0 || skipped > 0 || pausiert > 0` oder
     `platformFailed`. Pausierte Schlüssel kommen **je Anfrage** hinzu und werden **nicht** im
     Seitenmengen-Cache gespeichert — sonst wäre `staleWarning` bei Treffer und Miss
     verschieden.
4. **Cache-Semantik** (ersetzt die vorläufige Regel aus A11a, `route.ts` ~Z. 984–992) —
   **das ist die Behebung des bekannten Befunds und darf nicht entfallen:**
   - Antwort-Cache der Standardansicht wird geschrieben bei `isDefaultBrowseQuery &&
     !platformFailed` — **nicht** mehr an `staleWarning` gekoppelt. Eine einzelne nicht
     überlagerbare, pausierte oder übersprungene Karte wird mit `staleWarning: true` gecacht.
   - Bei `platformFailed`: **nicht** in den Antwort-Cache, und der Miss-Zweig setzt
     `Cache-Control: no-store` statt `public, s-maxage=10, stale-while-revalidate=30`.
     Der Treffer-Zweig (~Z. 366) bleibt unverändert, ein Treffer ist nie ein Plattformfehler.
   - Überlagerung bewusst aus: unverändert cachebar, `staleWarning: false`.
   - Cache-Schlüssel der Standardansicht auf `…:v3`, in `route.ts` **und** `route.test.ts`.
5. Dateikopf der Route und des Guards: bis zu zehn Minuten Verzögerung, bis ein pausiertes
   Token wieder überlagert wird · ohne Redis wirken Merker, Pause und Seitenmengen-Cache je
   Prozess · `LENIENT`-Limit umgehbar und hier nicht gelöst · Zeile „Noch nicht auslieferbar"
   (~Z. 54) und der Kommentar „Vorläufige Cache-Regel bis A11b" entfernen bzw. ersetzen.
6. `state/assumption-ledger.md`, Format `Datum | Annahme | Fundstelle | Status | Aufgelöst am`,
   Vorbehalt und Fälligkeit im Text, `Status` = `offen`: (a) Bündelaufruf zählt als ein Aufruf —
   vor A10-Stufe-1 messen · (b) Produktion hat `REDIS_URL`, Zahl der Instanzen, CDN; ohne Redis
   verdrängt der lokale Fallback bei mehr als 5000 Pausenschlüsseln zuerst Merker und
   Seitenmengen-Einträge · (c) `LENIENT`-Limit umgehbar · (d) 30 s Seitenmengen-Cache
   unkritisch · (e) `staleWarning` wird von keiner Oberfläche gelesen (Lücke zu V32) ·
   (f) bei Plattformausfall läuft die Standardansicht bis zu 60 s ohne Antwort-Cache, jede
   Anfrage geht an MongoDB.
7. Tests:
   - `route.test.ts`: `shared-cache`-Ersatz auf eine **zustandsbehaftete `Map`** umstellen
     (`get`/`set` mit TTL-Feld, `beforeEach` leert sie), die bestehenden Assertions über
     `defaultKeyCalls` bleiben möglich.
   - **Regressionstest des bekannten Befunds (Pflicht):** Standardansicht, eine Karte
     dauerhaft `failed` von der Plattform. Aufruf 1 → genau **ein** `discoverTokens`, Antwort
     im Antwort-Cache (`…:v3`) mit `staleWarning: true`. Antwort-Cache und Seitenmengen-Cache
     danach leeren, Aufruf 2 innerhalb der Pause → das Token ist **nicht** im Aufruf,
     `staleWarning: true`, Antwort wieder im Antwort-Cache. Dasselbe einmal mit `queued`.
   - Karte ohne lesbare Identität bzw. mit abweichender `chainId` auf Seite 1 → Antwort
     **im** Antwort-Cache, `staleWarning: true`.
   - Der A11a-Test ~Z. 408 bleibt als Plattformfehler-Test, umbenannt
     („cacht bei Plattformausfall nicht") und erweitert: `Cache-Control: no-store`, Merker
     gesetzt. Dasselbe für `PlatformResponseError`.
   - Seitenmenge unter anderer Sortierung → **ein** Aufruf in Summe · Seitenmengen-Treffer →
     null · Merker gesetzt → null Aufrufe, `staleWarning: true`, `no-store` ·
     Whitelist-Ablehnung wird **nicht** pausiert · pausierte Identität → `staleWarning: true`
     bei Treffer **und** Miss · alle Identitäten pausiert → null Aufrufe.
   - `items-overlay-guard.test.ts` (neu): Merker setzen/lesen/ablaufen · Pause je Identität ·
     `filterPaused` lässt Nicht-Pausierte durch · Hash unabhängig von der Reihenfolge und
     stabil · TTL als ganze Sekunden · Round-Trip mit dem **echten** `shared-cache` ohne
     `REDIS_URL` (Prozess-Fallback): Wert kommt als Plain-Object zurück; `undefined` zählt als
     Miss (`== null`).
   - Neue Dateien tragen den Kopf nach `docs/kommentar-standard.md`.

NICHT:
- Das `LENIENT`-Limit der Route ändern oder eine eigene Ratenbegrenzung daneben bauen.
- `shared-cache.ts` erweitern oder einen Fehlerpfad dafür erfinden; eigene Ablage in MongoDB
  oder im Prozessspeicher **neben** dem gemeinsamen Cache bauen.
- Alles ohne `ready` pausieren, oder Ablehnungen des Whitelist-Filters pausieren.
- Die Cache-Entscheidung an `dataSource` oder `staleWarning` hängen.
- Die Antwortform von `discoverTokens` oder der Route-Antwort ändern (`platformFailed` bleibt
  intern und geht **nicht** in die JSON-Antwort).
- Suche, Namenssortierung, `$lookup` oder Pipeline anfassen.
- Die Vorwärmung (`init-services.ts`) ändern.
- Eine UI-Kennzeichnung für `staleWarning` bauen (Lücke zu V32, im Ledger).
- Das Flag einschalten (A10).
- Committen oder pushen ohne ausdrückliche Freigabe.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde, Richtwert ein halber Tag. Neu:
Guard-Datei mit Test; geändert: Route, `write.ts`, `write.test.ts`, `route.test.ts`, Ledger.
**Unverzichtbar** sind SCOPE 3 (Merkmal `platformFailed`), 4 (Cache-Semantik, Behebung des
Befunds) und die Pause aus SCOPE 2 samt Regressionstest. Sprengt etwas den Rahmen, darf
**nur** der Seitenmengen-Cache als eigene Korrekturrunde gemeldet werden — das Flag bleibt bis
A10 ohnehin aus.

OUTPUT:
- Die Dateien aus SCOPE im Arbeitsbaum, unkommittet.
- Kurzbericht: Exit-Code von `npm run check`, Zahl neuer Tests, die **gemessene** Zahl der
  `discoverTokens`-Aufrufe je Szenario (Aufrufstelle, nicht HTTP), die gewählten Werte der
  drei Konstanten mit Begründung, und was ohne Redis nur je Prozess wirkt.
- Beim Stagen ausschließlich explizite Pfade, nie `-A` oder `.`.
- KEIN Commit ohne Freigabe. Für den Commit den Skill `git-flow` nutzen.

ESCALATE:
- Die Schnittstelle von `shared-cache.ts` reicht für Hash-Schlüssel oder TTL nicht: anhalten,
  nicht die Schnittstelle erweitern.
- `isRejectedByWhitelist` lässt sich nicht ohne Änderung der Antwortform von `discoverTokens`
  bauen: anhalten.
- Ein bestehender A11a-Test kippt durch die neue Reihenfolge: Befund melden, nicht den Test
  anpassen. **Keine** Eskalation lösen aus: der Schlüsselwechsel `v2` → `v3` in
  `DEFAULT_CACHE_KEY`, der Umbau des `shared-cache`-Ersatzes auf eine `Map` und die
  Umbenennung des Tests ~Z. 408 — alle drei sind hier vorgesehen.
- Der Seitenmengen-Cache liefert nach einem erfolgreichen Refresh veraltete Überlagerungen:
  melden; 30 s sind eine Annahme.
- Die Cache-Regel (Nr. 4) widerspricht einem anderen bestehenden Test der Standardansicht:
  anhalten und melden.
- `npm run check` wird rot: Befunde melden, nicht durch `any` grün machen.

FOLGT:
- **Reviewer-Pass** (`code-reviewer`) nach dem Bau, Fokus `platformFailed` und Cache-Regel.
- **A10, Stufe 1** — Fensterzählung messen: `x-ratelimit-remaining` vor und nach einem
  Discover-Aufruf mit mehreren Einträgen; A11 in die Messung aufnehmen. Vorher die offene Frage
  `REDIS_URL`/Instanzen/CDN klären.
- **E6-Rest, die Suche** — `state/plan-v2-plattform-integration.md`, Abschnitt 6.
- **Eigener Auftrag:** das `LENIENT`-Limit der öffentlichen Route.
