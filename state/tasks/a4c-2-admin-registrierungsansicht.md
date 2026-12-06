SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. Branch vom aktuellen `main`
anlegen. Danach `npm run check` laufen lassen (erwartet: Exit 0). Ist er rot,
anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: a4c-2-admin-registrierungsansicht

GOAL:
Die Admin-Ansicht `/admin/marketplace` zeigt den Registrierungsstand jeder
Whitelist-Collection an der NFT Data Platform. Ein Admin kann eine entfernte
Collection als „an Plattform gemeldet" markieren, einen Abgleich sofort auslösen
und eine aufgegebene Registrierung erneut anstoßen. Prüfbar an:
- `GET /api/admin/platform-registrations` liefert die Einträge der aktuellen
  Chain, sortiert nach Handlungsbedarf, dazu `platformConfigured`;
- `POST … { action: 'mark_reported', contractAddress }` wandelt nur
  `pending_deregistration` in `deregistration_reported` und setzt `reportedBy` auf
  die Admin-Adresse aus der Sitzung; jeder andere Zustand → 409;
- `POST … { action: 'retry', contractAddress }` wandelt nur `registration_failed`
  in `pending_registration` mit `attempts: 0`; jeder andere Zustand → 409;
- `POST … { action: 'reconcile' }` ruft `reconcilePlatformRegistrations()` und
  liefert dessen Ergebnis; ist die Plattform nicht konfiguriert → 409;
- ungültige Eingabe → 400, ohne Admin-Sitzung → 401/403 (über `apiHandler`
  mit `admin: true`);
- die Oberfläche zeigt Laden, Leer, Fehler, „Plattform nicht konfiguriert" und die
  Liste; Adressen brechen um statt das Layout zu sprengen; auf schmalen
  Bildschirmen Karten statt Tabelle; Chain-ID und Adresse sind kopierbar;
- `npm run check` endet mit Exit 0.

V-Abdeckung: V63 (Admin-Zustand „Abmeldung an Plattform ausstehend", bis ein
Admin ihn als gemeldet markiert). Mit A4c-1 ist V63 damit vollständig.

CONTEXT:
- [Fakt] A4c-1 ist gemergt (#36): Store `src/lib/db/platform-registrations.ts`,
  Abgleich `src/services/nft-sync/platform-registration-sync.ts` mit
  `reconcilePlatformRegistrations(deps)`, Zustände laut
  `docs/adr/0003-plattform-registrierungszustand.md`.
- [Fakt] Admin-Routen laufen über `apiHandler(fn, { admin: true })`; die
  Admin-Adresse steht danach in `req.userAddress`
  (`src/lib/middleware/auth.ts`, `withAdmin`). Zusätzlich prüft
  `src/middleware.ts` das `admin-session`-Cookie an der Kante.
- [Fakt] `src/app/admin/marketplace/page.tsx` ist eine Client-Komponente mit
  Tailwind-Klassen und verwaltet dort schon die Whitelist on-chain.
- [Schlussfolgerung] „Abgleich jetzt" läuft im Web-Prozess. Die Lease aus A4c-1
  verhindert gleichzeitige Plattform-Aufrufe mit dem Worker.
- [Schlussfolgerung] `registration_failed` hätte ohne „erneut versuchen" keinen
  Ausweg außer der Datenbank. Das wäre für ein produktionsreifes Paket zu wenig.
- [Fakt] `reactivation_required` braucht die Status-Route der Plattform mit
  `collections:write` (E-A4c-1, offen). Die Ansicht zeigt dafür nur einen Hinweis.
- [Empfehlung, YAGNI] `MarketplaceGovernanceSidebar` und `TransactionBuilder`
  zeigen den Zustand nicht (Plan v2, A4c, Nachtrag 04.12.2026).

SCOPE:
1. Store: `markReported(key, adminAddress, now)` und `retryFailed(key, now)`, beide
   mit Zustandsfilter und Rückgabe, ob etwas geändert wurde. Tests.
2. Route `src/app/api/admin/platform-registrations/route.ts`: GET und POST nach
   GOAL, Eingabe mit zod geprüft, typisierte Fehler aus `@/lib/api`. Tests.
3. Komponente `src/app/admin/components/platform/PlatformRegistrationsPanel.tsx`
   mit allen Zuständen, eingebunden in `src/app/admin/marketplace/page.tsx`
   unterhalb der Whitelist-Verwaltung. Komponententest für Leer, Fehler und
   „als gemeldet markieren".
4. Doku: `docs/api/routes.md` (neue Admin-Route), Kopfkommentare.

NICHT:
- Die Plattform zum Abmelden oder Reaktivieren aufrufen (E-A4c-1).
- Den Abgleich aus A4c-1 inhaltlich ändern.
- `MarketplaceGovernanceSidebar`, `TransactionBuilder`, den Event-Listener.
- Neue Abhängigkeiten. Kein neues `any`.

BUDGET:
Ein Baudurchgang plus höchstens eine Korrekturrunde, Richtwert 3 Stunden.

OUTPUT:
- Die Dateien aus SCOPE im Arbeitsbaum, unkommittet.
- Kurzbericht: was geändert wurde, Zahl der neuen Tests, Exit-Code von
  `npm run check`, echte Blocker.
- Beim Stagen ausschließlich explizite Pfade, nie `-A` oder `.`.
- Kein Commit ohne Freigabe.

ESCALATE:
- `withAdmin` liefert keine Admin-Adresse → anhalten, nicht `reportedBy` leer lassen.
- Die Einbindung in `page.tsx` verlangt einen Umbau der Seite → anhalten.
- `npm run check` wird rot aus Gründen außerhalb des Scopes → anhalten.

FOLGT:
A10-1b (Registrierung in der Alpha abnehmen, braucht A0), A5.
