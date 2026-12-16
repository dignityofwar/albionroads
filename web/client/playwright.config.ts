import { defineConfig, devices } from '@playwright/test';

// Browser smoke tests: the real client (Vite) talking to the real server and a
// real PostgreSQL database. Kept deliberately tiny — one happy path that proves
// the pieces fit together. Behaviour belongs in the Vitest suites.
//
// Needs DATABASE_URL pointing at a throwaway database (migrations run on server
// boot). See docs/testing.md.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL must be set to run the e2e tests (see docs/testing.md).');
}

const CLIENT_URL = 'http://localhost:5173';
const SERVER_URL = 'http://localhost:3001';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: CLIENT_URL,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    // Lets a machine with a preinstalled Chromium use it instead of downloading one.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
  webServer: [
    {
      command: 'pnpm --filter server exec tsx src/index.ts',
      url: `${SERVER_URL}/api/health`,
      env: { DATABASE_URL: databaseUrl, JWT_SECRET: 'e2e-secret', PORT: '3001' },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm exec vite --port 5173 --strictPort',
      url: CLIENT_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
