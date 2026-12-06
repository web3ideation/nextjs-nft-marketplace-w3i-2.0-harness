# ADR-0003 — Registrierungszustand der Plattform-Collections in eigener MongoDB-Collection

**Datum:** 2026-12-04
**Status:** Entschieden (Niklas, 04.12.2026, mit der Entscheidung zu P9)

## Kontext

V63 (`specs/marktplatz-fertigstellung.md`) verlangt zweierlei: Jede Collection der
Diamond-Whitelist wird genau einmal an der NFT Data Platform registriert
(`POST /api/v1/refresh/collection`), und eine von der Whitelist entfernte Collection
erscheint in der Admin-Ansicht als „Abmeldung an Plattform ausstehend", bis ein Admin sie als
gemeldet markiert.

`[Fakt]` Keine vorhandene MongoDB-Collection trägt Registrierungs- oder Abmeldezustände
(`state/plan-v2-plattform-integration.md`, A4c). Plan v2 (Artefakt A-6) verlangt die
Schema-Entscheidung vor dem Vertrag.

`[Fakt]` P9 ist am 04.12.2026 als **Abgleich** entschieden: Ein getakteter Lauf im Worker und
ein Admin-Knopf im Web rufen dieselbe Funktion auf (Plan v2, A4c, Nachtrag). Damit schreiben
zwei Prozesse auf denselben Zustand.

`[Schlussfolgerung]` Ohne gespeicherten Stand gibt es kein „genau einmal": Der Abgleich muss
wissen, welche Collections schon registriert sind. Ohne eine atomare Übernahme je Collection
registrieren Worker und Admin-Knopf dieselbe Collection doppelt.

## Optionen

1. **Neue Collection `platform_collection_registrations`**, ein Dokument je
   `{chainId, contractAddress}` mit eindeutigem Index. Vorteile: atomare Übernahme je Eintrag
   über `findOneAndUpdate` mit Lease, abfragbar für die Admin-Ansicht, kein Konflikt mit
   anderen Schreibern. Nachteil: eine Collection mehr.
2. **Feld in `admin_config`**. Vorteil: keine neue Collection. Nachteile: ein wachsendes Array
   in einem Dokument, keine atomare Übernahme je Collection ohne Array-Filter-Akrobatik und
   Schreibkonflikte zwischen den Prozessen.
3. **Redis**. Vorteil: schnell, schon vorhanden. Nachteile: flüchtig, ohne Prüfpfad für die
   Admin-Ansicht, und nicht in jeder Umgebung garantiert (`state/assumption-ledger.md`, A11b (b)).

## Entscheidung

Option 1: Collection `platform_collection_registrations`.

- Schlüssel: `chainId` (Zahl) und `contractAddress` (kleingeschrieben), eindeutiger Index auf
  beiden.
- Felder: `status`, `firstSeenAt`, `registeredAt`, `lastJobId`, `attempts`, `lastError`,
  `nextAttemptAt`, `leaseUntil`, `removedAt`, `reportedAt`, `reportedBy`.
- Zustände:
  - `pending_registration`: auf der Whitelist gesehen, noch nicht angenommen.
  - `registration_requested`: die Plattform hat den Auftrag angenommen (`queued`/`running`,
    `lastJobId` gesetzt). Der Abgleich fragt im nächsten Lauf mit demselben Aufruf nach. Das ist
    idempotent, weil die Plattform eine deterministische Job-ID vergibt
    (`buildIdempotencyKey`, `packages/queue/src/index.ts` bei `cea0ea4`).
  - `registered`: die Plattform meldet den Auftrag als fertig (`status: 'done'`; BullMQ
    `completed` wird dort zu `done`, `mapBullMqStateToJobStatus`).
  - `registration_failed`: die Höchstzahl an Versuchen ist erreicht. Keine automatischen
    Versuche mehr, `logger.error`, sichtbar in der Admin-Ansicht.
  - `reactivation_required`: die Plattform antwortet `409 collection_disabled`. Die Collection
    ist dort abgeschaltet und muss erst über die Status-Route reaktiviert werden (Scope
    `collections:write`). Keine automatischen Versuche.
  - Entfernung, wenn die Plattform die Collection kennt → `pending_deregistration` →
    `deregistration_reported` (vom Admin gesetzt, A4c-2). Sonst → `withdrawn`.
    „Kennt sie" heißt: `registration_requested`, `registered`, oder `registration_failed`
    mit gesetzter `lastJobId` (Nachtrag beim Bau, Code-Review A4c-1), ebenso
    `pending_registration` mit gesetzter `lastJobId` — nach „erneut versuchen" oder erneuter
    Aufnahme bleibt die Job-ID stehen (Nachtrag beim Bau, Code-Review A4c-2).
    Erneute Aufnahme → `pending_registration`.
- Die Lease (`leaseUntil`) ist zugleich Schreibmarke: Ergebnisse eines Aufrufs werden nur
  geschrieben, solange die Lease noch die eigene ist (Nachtrag beim Bau, Code-Review A4c-1).
- Index in `src/lib/db/setup-indexes.ts`, Eintrag in `docs/database/README.md`.

## Begründung

Die atomare Übernahme je Collection ist die Bedingung für „genau einmal" über zwei Prozesse.
Mit einem Dokument je Collection ist sie ein einzelnes `findOneAndUpdate`. Der Zustand muss
einen Neustart überleben, weil er sonst nach jedem Deploy zu einer erneuten Registrierung
aller Collections führt.

## Folgen

- Es ist die erste Collection, die nur Betriebszustand trägt. Sie schreibt nicht in
  `nft_metadata`, `marketplace_items` oder `nft_stats`, also braucht sie keine
  Cache-Invalidierung über `src/lib/cache.ts`.
- Eine automatische Abschaltung an der Plattform (Status-Route, `disabled`) ist **nicht** Teil
  dieser Entscheidung. Sie bleibt offen (Entscheidung E-A4c-1, Wolfgang) und bräuchte höchstens
  zusätzliche Zustände, keine neue Collection.

## Revisionsbedingung

Bietet die Plattform eine Abfrage des Registrierungsstands je Client an, ist zu prüfen, ob der
lokale Stand dann doppelt geführt wird und entfallen kann.
