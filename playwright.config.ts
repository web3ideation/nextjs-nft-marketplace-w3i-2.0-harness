import { defineConfig } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: 'tests/e2e',
  // Die Kaufpfad-Suite braucht anvil und einen eigenen Next-Server (eigener
  // webServer, eigenes Projekt `npm run test:e2e:kaufpfad` über
  // tests/e2e/kaufpfad/playwright.config.ts) und läuft hier nicht mit.
  testIgnore: '**/kaufpfad/**',
  timeout: 60_000,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html']],
});
