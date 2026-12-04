# Selbst gehostete Schriften

Die Schriften des Root-Layouts (`src/app/layout.tsx`) werden über
`next/font/local` aus diesem Ordner geladen statt über `next/font/google`.
Grund: `next/font/google` lädt beim Build von Google Fonts und hat CI-Builds
sporadisch abbrechen lassen (siehe `CLAUDE.md`, „Bekannte Fallen“).

| Schrift | Gewichte | Subset | Lizenz |
|---|---|---|---|
| Poppins | 400, 500, 700 | latin | SIL OFL 1.1 (`OFL-poppins.txt`) |
| Roboto | 400, 500, 700 | latin | SIL OFL 1.1 (`OFL-roboto.txt`) |
| Inter | 400, 500, 600 | latin | SIL OFL 1.1 (`OFL-inter.txt`) |

Herkunft: unveränderte `woff2`-Dateien aus den npm-Paketen `@fontsource/poppins`,
`@fontsource/roboto` und `@fontsource/inter` (Unterordner `files/`), die die
Google-Fonts-Dateien unverändert weiterverteilen. Die OFL erlaubt Weitergabe
und Einbettung; die Lizenztexte müssen bei den Dateien bleiben.

Gewicht oder Schrift ergänzen: passende `<name>-latin-<gewicht>-normal.woff2`
aus dem jeweiligen `@fontsource`-Paket hierher kopieren (z. B. per
`npm pack @fontsource/<name>`), den Lizenztext mitnehmen und den Eintrag im
`src`-Array von `localFont()` in `src/app/layout.tsx` ergänzen.
