SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach `git status` zeigen; der Stand muss `main` @ `ed1dd39` (A11b gemergt, PR #23)
oder neuer enthalten.

## TASK: a10-1a-abnahmeprotokoll

GOAL:
`state/abnahme-plattform-integration.md` existiert mit einem ausführbaren Protokoll für
A10 Stufe 1a: je Schritt Ziel, V-Bezug, Vorbedingung, Handgriff, erwartetes Ergebnis und ein
leeres Feld für das Beobachtete. Plan v2 und Ledger sind nachgezogen. `npm run check` → Exit 0.

Herkunft: Challenge vom 03.12.2026 (Urteil `GO_MIT_AUFLAGEN`), Freigabe zum Bau durch Niklas
am 03.12.2026.

CONTEXT:
- [Fakt] A10 ist „kein Code, Nachweisarbeit"; Ablageort laut Plan v2 Befund 20 ist
  `state/abnahme-plattform-integration.md`.
- [Fakt] V38 Stufe 1: Signierung, 409 (V11), 429, degradierter Pfad (V32), Registrierung (V63),
  gegen die Alpha hinter Traefik mit Allowlist und TLS.
- [Fakt] Registrierung ist Paket A4c, nicht gebaut, hängt an P9/V62 → nicht Teil von 1a.
- [Fakt] `npm run platform:smoke` deckt 200 → 409 → 200 ab (`scripts/dev/platform-smoke.ts`).
- [Fakt] `src/lib/nft-data-platform/rate-limit.ts` protokolliert `remaining` und `sentInWindow`
  je Antwort, auf Debug-Stufe (`nft_data_platform_rate_limit`).
- [Fakt] `/api/health` liefert `redis.mode` (`redis` | `memory`).
- [Fakt] Offene Ledger-Zeilen mit Fälligkeit A10: 25.09. (V11), 13.10. (zwei Prozesse),
  30.10. (Scopes A3b), 03.12. A11b (a), (b), (d), (f).
- [Fakt] Stand Niklas 03.12.2026: eine Web-Instanz plus Worker, Redis vorhanden, kein CDN.
- [Schlussfolgerung] Redis braucht keinen Code, nur den Nachweis per `/api/health`.
- [Annahme] Die Alpha-Instanz ist zum Lauf erreichbar; geprüft wird das im Protokoll selbst.

SCOPE:
1. `state/abnahme-plattform-integration.md` anlegen: Vorbedingungen, Signierung/409, Scopes,
   Fensterzählung, 429, degradierter Pfad, Betrieb; Stufe 1b und 2 nur als Überschrift.
2. Plan v2, Abschnitt A10 und Abhängigkeitsgraph: Teilung 1a/1b eintragen.
3. Ledger, Zeile A11b (b): Stand von Niklas ergänzen, Status offen lassen.
4. `state/memory-map.md`: Zeile für die Abnahmedatei.

NICHT:
- Kein Produktcode, keine Änderung unter `src/` oder `scripts/`.
- Kein neues Skript für die Messungen.
- Keine Ergebnisse eintragen; kein Schritt gilt als bestanden.
- Keine Zugriffe auf `.env*`, keine Zugangsdaten, keine Allowlist-IPs.
- Kein Inhalt für Stufe 1b, Stufe 2, Budget je Pfad, CDN-Einrichtung.
- Keine offene Ledger-Zeile auf „aufgelöst" setzen.

BUDGET: ein Durchgang plus max. eine Korrekturrunde, Richtwert 45 Minuten.

OUTPUT: die neue Abnahmedatei, Diffs an Plan v2, Ledger und memory-map, Kurzbericht mit
Exit-Code von `npm run check`. KEIN Commit ohne Freigabe.

ESCALATE:
- Ein Ledger-Eintrag widerspricht dem Code → anhalten, nicht im Protokoll glätten.
- `check-docs` schlägt wegen eines Verweises an.

FOLGT: Menschlicher Lauf 1a (Niklas, nach den Vorbedingungen) · Vertrag A10-Budget je
Anfragepfad (nach A5/A6) · A10-1b nach A4c.
