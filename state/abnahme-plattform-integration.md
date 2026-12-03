<!-- Ziel-Pfad im Repo: state/abnahme-plattform-integration.md -->
# Abnahme Plattform-Integration (A10)

Ablageort der Nachweise für Paket A10 aus `state/plan-v2-plattform-integration.md`
(Befund 20). Hier stehen die Prüfschritte der Abnahme und, nach einem Lauf, was
beobachtet wurde. Ein Schritt gilt erst als bestanden, wenn das Feld
**Beobachtet** ausgefüllt ist, mit Datum, ausführender Person und Beleg (Logzeile,
Ausgabe, Screenshot-Ablage). Ein grünes `npm run check` belegt hier nichts (E3).

Angelegt am 03.12.2026 mit Vertrag `state/tasks/a10-1a-abnahmeprotokoll.md`.
Noch kein Schritt ist gelaufen.

**Was hier nicht hingehört:** Zugangsdaten, Schlüssel, IP-Adressen der Allowlist,
Werte aus `.env*`. Nur „gesetzt / nicht gesetzt" und Namen von Variablen.

## Aufteilung

| Stufe | Inhalt | Wann | Status |
|---|---|---|---|
| 1a | Signierung, 409, Scopes, Fensterzählung, 429, degradierter Pfad, Betrieb | sobald die Vorbedingungen unten erfüllt sind | offen |
| 1b | Registrierung (V63) | nach Paket A4c | offen, blockiert |
| 2 | Wallet-Ansicht, Detailseite, Sell-Flow, Kaufpfad | nach Niklas' Backfill-Meldung und A5, A6, A7c | offen, blockiert |

Grundlage: V38 in `specs/marktplatz-fertigstellung.md`. Alle Stufen laufen gegen die
Alpha-Instanz der Plattform hinter Traefik mit IP-Allowlist und TLS, nicht lokal.

---

## Stufe 1a

### 1a.0 Vorbedingungen

Jede Zeile wird vor dem ersten Schritt abgehakt. Fehlt eine, wird der Lauf nicht
begonnen.

| Vorbedingung | Wer | Erfüllt (Datum, Person) |
|---|---|---|
| Zugangsdaten `alpha-read` und `alpha-ops` für die Marktplatz-Alpha ausgestellt | Niklas | |
| Ausgehende IP der Marktplatz-Alpha in der Allowlist der Plattform-Alpha | Wolfgang / Niklas | |
| Plattform-Alpha über TLS erreichbar, Index leer | Niklas | |
| Prüfstand-Commit der Plattform-Alpha ist `cea0ea4` (E5) | Niklas | |
| `NFT_DATA_PLATFORM_ENABLED` in der Marktplatz-Alpha an | Niklas | |
| `REDIS_URL` in Web **und** Worker der Marktplatz-Alpha gesetzt | Niklas | |
| `REDIS_SSE_CHANNEL` je Umgebung gesetzt, mit echtem Umgebungsnamen statt `<env>` (V64, Ledger 15.10.2026) | Niklas | |
| Für 1a.4: Testclient mit niedrigem Fensterlimit auf der Plattform-Alpha vorhanden, oder ein angekündigtes Zeitfenster | Niklas | |

### 1a.1 Signierung und Replay-Schutz

- **Ziel:** V11 — dieselbe signierte Anfrage zweimal wird abgelehnt, eine korrekt neu
  signierte Wiederholung geht durch.
- **Löst auf:** Ledger 25.09.2026 (V11).
- **Handgriff:** `npm run platform:smoke` mit den Zugangsdaten der Alpha.
- **Erwartet:** drei Zeilen in dieser Reihenfolge: `200`, `409 replayed_request`, `200`;
  Exit 0. Bricht das Skript wegen fehlender Zugangsdaten ab, ist V11 **ungeprüft**, nicht
  bestanden.
- **Beobachtet:**

### 1a.2 Scopes der Aufrufe mit Wirkung

- **Ziel:** Jede Methode aus `src/lib/nft-data-platform/write.ts` bekommt mit dem Datensatz,
  den sie heute benutzt, keine `403 missing_scope`.
- **Löst auf:** Ledger 30.10.2026 (Scopes A3b).
- **Erwartung je Methode** (Scopes laut Plattform-Code, Datensatz laut `write.ts`):

  | Methode | Endpunkt | Verlangte Scopes | Datensatz heute | Beobachtet |
  |---|---|---|---|---|
  | `discoverTokens` | `POST /api/v1/tokens/discover` | `tokens:read` + `refresh:token` | `read` | |
  | `discoverWalletHoldings` | `POST /api/v1/owners/wallets/discover` | `owners:read` + `refresh:token` | `read` | |
  | `queueTokenRefresh` | `POST /api/v1/refresh/token` | `refresh:token` | `read` | |
  | `queueCollectionRefresh` | `POST /api/v1/refresh/collection` | `refresh:collection` | `ops` | |

- **Handgriff:** die Scopes der beiden Alpha-Clients auf der Plattform ablesen und gegen die
  Tabelle halten. Wo ein Aufruf live geprüft wird: eine einzelne Token-Identität, im Log
  nach `PlatformAuthError` mit `missing_scope` suchen.
- **Bei Abweichung:** nicht hier umstellen. Die Änderung ist je Methode ein
  `credentials`-Feld in `write.ts` und ein eigener Vertrag.
- **Beobachtet:**

### 1a.3 Fensterzählung

- **Ziel:** belegen, wie ein gebündelter Discover im `alpha-read`-Fenster zählt, und dass die
  eigene Zählung neben dem Restbudget auswertbar ist (V34).
- **Löst auf:** Ledger 03.12.2026 A11b (a); liefert Messwerte für Ledger 13.10.2026
  (zwei Prozesse, getrennte Zähler).
- **Vorbereitung:** `LOG_LEVEL=debug` im Web-Prozess der Alpha für die Dauer des Schritts.
  Die Zeile `nft_data_platform_rate_limit` schreibt `src/lib/nft-data-platform/rate-limit.ts`
  auf Debug-Stufe; in der Produktion steht der Logger sonst auf `info` (`src/lib/logger.ts`).
- **Handgriff:** die Marktplatz-Übersicht laden, sodass eine Seite mit mehreren Karten einen
  `discoverTokens`-Aufruf auslöst. Die beiden Zeilen `nft_data_platform_rate_limit`
  unmittelbar vor und nach diesem Aufruf ablesen.
- **Erwartet:** `remaining` fällt um **1** und `sentInWindow` steigt um **1** für einen
  Discover mit mehreren Identitäten. Fällt `remaining` um die Zahl der Identitäten, ist die
  Annahme A11b (a) widerlegt.
- **Zusatz zwei Prozesse:** läuft der Worker im selben Fenster als Aufrufer mit, fällt
  `remaining` schneller als `sentInWindow` des Web-Prozesses steigt. Die Differenz notieren.
- **Beobachtet:** Anzahl Identitäten im Discover · `remaining` vorher/nachher ·
  `sentInWindow` vorher/nachher

### 1a.4 Verhalten bei 429

- **Ziel:** V34 — ein `429` führt zu Backoff bis zur nächsten Fenstergrenze, nicht zu
  sofortiger Wiederholung; die Oberfläche zeigt einen eigenen Zustand statt eines
  generischen Fehlers.
- **Handgriff, bevorzugt:** Marktplatz-Alpha vorübergehend mit einem Testclient der Plattform
  betreiben, dessen Fensterlimit niedrig ist (zum Beispiel 10 je Minute), und die Übersicht
  oder Detailseite so oft laden, bis die Plattform `429` sendet.
- **Handgriff, Ausweichweg:** in einem angekündigten Zeitfenster `alpha-read` ausschöpfen.
  Der Worker ist in dieser Zeit mitgesperrt.
- **Erwartet:** genau eine Zeile `nft_data_platform_rate_limit_exhausted` mit `blockedForMs`
  bis zur nächsten Minutengrenze; bis dahin keine weiteren Anfragen dieses Datensatzes an die
  Plattform; danach Erholung ohne Neustart.
- **Beobachtet:**

### 1a.5 Degradierter Pfad

- **Ziel:** V32 — fällt die Plattform aus, bleiben Übersicht, Detailseite und Collections
  nutzbar, aus dem Rückfallweg und als möglicherweise veraltet gekennzeichnet.
- **Löst auf:** liefert Beobachtung zu Ledger 03.12.2026 A11b (f).
- **Handgriff:** Plattform-Alpha für den Marktplatz unerreichbar machen (Dienst anhalten oder
  Allowlist-Eintrag vorübergehend entfernen). Danach Übersicht, eine Detailseite und die
  Collections-Ansicht laden. Nach mehr als 60 Sekunden Plattform wieder erreichbar machen.
- **Erwartet:**
  - `/api/marketplace/items`: Antwort mit `Cache-Control: no-store`, Karten mit lokalen Werten.
  - `/api/nft/detail` und `/api/collections`: `dataSource: 'local-fallback'` und
    `staleWarning: true`.
  - Die Oberfläche zeigt den Hinweis auf möglicherweise veraltete Daten, keinen generischen
    Fehler.
  - Nach der Erholung ist die Überlagerung binnen etwa einer Minute zurück
    (`PLATFORM_DOWN_TTL_MS`).
- **Beobachtet:**

### 1a.6 Betrieb

- **Ziel:** die offene Betriebsfrage aus Ledger 03.12.2026 A11b (b) mit Belegen schließen,
  und die Header-Prüfung aus V38.
- **Handgriffe und Erwartung:**

  | Prüfung | Handgriff | Erwartet | Beobachtet Alpha | Beobachtet Produktion |
  |---|---|---|---|---|
  | Redis im Web-Prozess | `GET /api/health` | `infrastructure.redis.mode` ist `redis` | | |
  | Redis im Worker | Log des Worker-Starts oder Health-Ausgabe des Worker-Prozesses | Redis verbunden, kein Rückfall auf Speicher | | |
  | Zahl der Web-Instanzen | Coolify-Ansicht | 1 (Stand Niklas 03.12.2026) | | |
  | CDN vor dem Marktplatz | DNS und Antwort-Header | kein CDN (Stand Niklas 03.12.2026) | | |
  | Forwarded-Header hinter Traefik | eine Anfrage mit selbst gesetztem `X-Forwarded-For` an eine Route mit Rate-Limit | der selbst gesetzte Wert wird von Traefik nicht als Client-IP durchgereicht | | |

- **Hinweis:** kommt später ein CDN oder ein anderer Proxy vor Traefik, ist die letzte Zeile
  zu wiederholen.

---

## Stufe 1b — Registrierung (V63)

Folgt nach Paket A4c. Hängt an der Entscheidung zu P9 (V62), Plan v2 Abschnitt 3.

## Stufe 2

Folgt nach Niklas' Backfill-Meldung und den Paketen A5, A6 und A7c.
