/**
 * Eigene Playwright-Konfiguration für die Kaufpfad-Suite (Vertrag 1, Scope 5).
 *
 * Bewusst eine eigene Datei statt eines zusätzlichen Projekts in der
 * Root-`playwright.config.ts`: Playwright startet jeden konfigurierten
 * `webServer`-Eintrag für JEDEN Lauf der Konfiguration, unabhängig von
 * `--project`-Filtern. Ein `kaufpfad`-Projekt mit eigenem `webServer` in der
 * Root-Datei hätte also auch `smoke.spec.ts` und
 * `oneinch-swap.sanity.spec.ts` gezwungen, Foundry zu brauchen und auf anvil
 * zu warten — ein Verhaltenswechsel für Specs, die laut Vertrag unverändert
 * bleiben sollen. Mit einer eigenen Config bleibt die Root-Datei unberührt.
 *
 * `webServer` ist hier ein Array aus zwei voneinander unabhängigen
 * Hintergrundprozessen (Playwright unterstützt das genau dafür):
 * - `anvil-fixture.ts` startet den Sepolia-Fork und legt das Listing an;
 *   `wait.stdout` lässt Playwright erst weiterlaufen, wenn beides steht,
 *   nicht schon, wenn anvil nur den Port geöffnet hat.
 * - `next dev` läuft mit `APP_RUNTIME_ROLE=web`, ohne WalletConnect-ID
 *   (Entscheidung 5 der Spec) und mit der Sepolia-RPC-URL auf anvil
 *   umgebogen.
 */

import { defineConfig } from '@playwright/test';
import { resolve } from 'path';
import { tmpdir } from 'os';
import {
  ANVIL_RPC_URL,
  ANVIL_WS_URL,
  READY_MARKER,
  WEB_BASE_URL,
  WEB_PORT,
} from './fork-config';

const repoRoot = resolve(__dirname, '../../..');

// Artefakte (Video, Screenshot, Trace, HTML-Report) bewusst außerhalb des
// Repos: `next dev` beobachtet mit Webpack den ganzen Projektbaum, und
// Playwright schreibt Video/Trace schon WÄHREND des Laufs, nicht erst danach.
// Lägen sie unter `test-results/` im Repo, löst jeder Frame einen
// Neukompilierungs-Zyklus aus — in der Praxis beobachtet als Dutzende
// Remounts der Seite binnen einer Minute (jeder erneute Mount von
// `CollectionsProvider` etc. feuert seinen Fetch neu ab, sichtbar als
// endlose "[Collections API] Error"-Zeilen), bis Chromium nicht mehr auf
// Klicks reagiert und sich der Kontext nicht mehr sauber schließen lässt.
const artifactsRoot = resolve(tmpdir(), 'kaufpfad-playwright');

export default defineConfig({
  testDir: __dirname,
  outputDir: resolve(artifactsRoot, 'test-results'),
  timeout: 60_000,
  retries: 0,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: WEB_BASE_URL,
    // Die CSP der App (`next.config.ts`) erlaubt nur `connect-src 'self'
    // https: wss:` und blockiert damit anvil auf http://127.0.0.1. Nur im
    // Testbrowser aufgehoben; die CSP selbst prüft diese Suite also nicht.
    // Fremde Hosts sperrt `network-boundary.ts`.
    bypassCSP: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: resolve(artifactsRoot, 'report') }]]
    : [['list'], ['html', { outputFolder: resolve(artifactsRoot, 'report') }]],
  webServer: [
    {
      name: 'anvil',
      command: 'npx tsx tests/e2e/kaufpfad/anvil-fixture.ts',
      cwd: repoRoot,
      wait: { stdout: new RegExp(READY_MARKER) },
      timeout: 60_000,
      reuseExistingServer: false,
      // Ohne diese Angabe beendet Playwright den Prozess mit SIGKILL, und anvil
      // schreibt seinen Fork-Cache nicht mehr (siehe `anvil-fixture.ts`).
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      name: 'web',
      command: `npx next dev --port ${WEB_PORT}`,
      cwd: repoRoot,
      url: WEB_BASE_URL,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        APP_RUNTIME_ROLE: 'web',
        NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: '',
        NEXT_PUBLIC_RPC_SEPOLIA: ANVIL_RPC_URL,
        NEXT_PUBLIC_WSS_SEPOLIA: ANVIL_WS_URL,
      },
    },
  ],
});
