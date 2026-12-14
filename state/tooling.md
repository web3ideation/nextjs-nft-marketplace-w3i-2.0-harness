<!-- Ziel-Pfad im Repo: state/tooling.md -->
# Tooling-Bestand — nextjs-nft-marketplace-w3i-2.0

## Im Einsatz

| Werkzeug | Zweck | Eingeführt (Datum) | Über Skill `werkzeug-auswahl` geprüft? |
|---|---|---|---|
| `.claude/skills/ponytail/` (vendorte Kopie, Versionspin `v4.8.4`, Lizenz MIT) | Ladder-Verfahren gegen Over-Engineering | 2026-09-08 (per `git log --diff-filter=A -1 --format=%as -- .claude/skills/ponytail/SKILL.md`, Commit `17b4b3a`) | [Annahme] vor diesem Programm übernommen, keine Prüfspur über den Skill `werkzeug-auswahl` gefunden — Datum stammt aus der Historie des Templates, nicht aus einer echten Einführung an diesem Tag |
| Foundry, genutzt wird nur `anvil` (Entwicklerwerkzeug, Binärdatei außerhalb des Repos, geprüft mit `v1.10.1`, Quelle `github.com/foundry-rs/foundry`, Lizenz MIT oder Apache-2.0) | Lokaler Sepolia-Fork für `npm run test:e2e:kaufpfad` | 2026-12-07 | Ja, 2026-12-13. Bedarf: Entscheidung K-E1 in `specs/e2e-kaufpfad.md`. Herkunft: Quell-Repo aktiv gepflegt, Release regulär. Risiko: führt fremden Code lokal aus; `foundryup` prüft die Binärdatei, installiert aber die jeweils neueste Version, die Pinnung für CI folgt in Vertrag 2. Datenwirkung: Leseanfragen an den RPC aus `E2E_FORK_RPC_URL`, keine Schlüssel, keine Transaktion an das echte Sepolia. Telemetrie: unklar, nicht geprüft. Keine Grundlast im Kontext. |

## Bewusst nicht installiert

Werkzeuge, die absichtlich NICHT eingesetzt werden, mit Begründung — das
verhindert, dass dieselbe Frage in einem späteren Zyklus erneut aufgemacht
wird, ohne dass die frühere Entscheidung sichtbar ist.

| Werkzeug | Warum nicht | Entschieden am |
|---|---|---|
| [FÜLLUNG] | | |
