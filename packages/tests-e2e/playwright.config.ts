import { defineConfig } from '@playwright/test';

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:5173';

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: WEB_URL,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    locale: 'en',
    storageState: '.auth/state.json',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'bun run serve',
      cwd: '../web',
      url: WEB_URL,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'bun run start',
      cwd: '../server/api',
      url: 'http://localhost:8000/health',
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
