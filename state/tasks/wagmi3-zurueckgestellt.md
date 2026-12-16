SCHRITT 0: Arbeitsverzeichnis ausgeben und gegen das im Auftrag genannte
Zielverzeichnis prüfen. Bei Abweichung: abbrechen, melden, nichts ändern.
Danach: `git status` und `git branch -vv` zeigen. `main` aktualisieren
(`git switch main`, `git pull --ff-only`), Branch
`docs/wagmi3-zurueckgestellt` anlegen, `npm run check` (erwartet: Exit 0).
Ist er rot, anhalten und melden.

Zielverzeichnis: C:\Users\hoffm\Programming\nextjs-nft-marketplace-w3i-2.0-harness

## TASK: wagmi3-zurueckgestellt

GOAL:
Die Entscheidung „wagmi 3 vorerst zurückgestellt" (K-E3) steht als
ADR-0002-Nachtrag mit prüfbaren Revisionsbedingungen im Repo, und Dependabot
öffnet keine Major-PRs mehr für `wagmi`, `@wagmi/*` und
`@rainbow-me/rainbowkit`, die nie gemergt werden können. Prüfbar an:
- Nachtrag in `docs/adr/0002-abhaengigkeiten-zurueckgestellt.md`.
- `.github/dependabot.yml` gültig (Schema), ohne neue Versions-Update-PRs.
- `npm run check` Exit 0.

CONTEXT:
- [Fakt] Entscheidung von Niklas, 16.12.2026 (Thread): bei `wagmi` 2 und
  RainbowKit 2 bleiben; kein Wechsel zu Reown AppKit.
- [Fakt] npm am 16.12.2026: `@rainbow-me/rainbowkit` neueste Version 2.2.11,
  Peer `wagmi ^2.9.0`; `wagmi` 3.7.12; `@reown/appkit-adapter-wagmi` 2.0.0
  (15.12.2026) mit Peer `wagmi >=3.0.0`.
- [Fakt] 78 Dateien unter `src/` importieren aus `wagmi`, 4 aus RainbowKit.
- [Fakt] Dependabot-Alerts am 16.12.2026: 24 high, 26 medium, 0 critical;
  CI-Audit (`--audit-level=critical`) grün. PR #44 ist geschlossen.
- [Fakt] Es gibt keine `.github/dependabot.yml`; Dependabot-PRs kommen heute
  nur aus Sicherheits-Updates.
- [Annahme] Laut GitHub-Doku („About customizing pull requests for security
  updates") gelten `ignore`-Regeln aus `dependabot.yml` auch für
  Sicherheits-Updates, und `open-pull-requests-limit: 0` schaltet
  Versions-Updates ab, ohne Sicherheits-Updates abzuschalten. Vor dem Bau in
  der aktuellen Doku nachlesen und im Bericht zitieren.
- [Fakt] Seit PR #67 gilt im ADR 0002: Ein PR, der `wagmi`, `viem` oder
  RainbowKit bewegt, wird nur mit grünem `e2e-kaufpfad` gemergt.

SCOPE:
1. Doku prüfen (siehe Annahme), Ergebnis mit Link im Bericht.
2. ADR-0002-Nachtrag „wagmi 3 zurückgestellt (K-E3)": Entscheidung, Datum,
   Begründung (Fakten oben), verworfene Optionen (AppKit: neuer Anbieter,
   Major einen Tag alt; eigene UI: viel Code ohne Mehrwert jetzt),
   Revisionsbedingungen — eine reicht:
   a) RainbowKit veröffentlicht eine Version mit `wagmi` 3 als Peer;
   b) eine kritische Sicherheitslücke im `wagmi`-2-/`viem`-2-Baum;
   c) `wagmi` 2 bekommt keine Sicherheits-Updates mehr;
   d) Stichtag 31.03.2027: dann neu entscheiden, Vorschlag eigene schlanke
      Connect-UI auf `wagmi` 3.
   Hinweis: Die Ignore-Regel unterdrückt auch Sicherheits-PRs für diese
   Majors; Alerts bleiben im Security-Tab sichtbar (Bedingung b).
3. `.github/dependabot.yml`: `npm`, Verzeichnis `/`,
   `open-pull-requests-limit: 0`, `ignore` für `wagmi`, `@wagmi/*`,
   `@rainbow-me/rainbowkit` mit `update-types: ["version-update:semver-major"]`.
   Kommentar mit Verweis auf den ADR-Nachtrag.
4. `npm run check`.

NICHT:
- Kein Bump von `wagmi`, `viem`, RainbowKit; kein App-Code.
- Keine weiteren Dependabot-Einstellungen (Gruppen, Zeitpläne für andere
  Pakete).
- Ruleset und Secrets nicht anfassen.

BUDGET: Ein Durchgang, Richtwert 30 Minuten.

OUTPUT:
- `docs/adr/0002-abhaengigkeiten-zurueckgestellt.md`, `.github/dependabot.yml`,
  dieser Vertrag als `state/tasks/wagmi3-zurueckgestellt.md`.
- Kurzbericht mit Doku-Zitat zu Schritt 1, `npm run check` Exit-Code.
- Staging nur mit expliziten Pfaden, `git diff --staged` vollständig zeigen.
  KEIN Commit ohne Freigabe von Niklas; Commit und Push brauchen je eine
  Freigabedatei.

ESCALATE:
- Die Doku widerspricht der Annahme (Ignore gilt nicht für
  Sicherheits-Updates oder Limit 0 schaltet sie ab): anhalten, melden.
- Das Anlegen von `dependabot.yml` würde Versions-Update-PRs erzeugen.
