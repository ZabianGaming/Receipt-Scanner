import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'apps/ocr-lab/e2e',
  timeout: 600_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5174' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'pnpm --filter @receipts/ocr-lab dev:e2e',
    url: 'http://localhost:5174',
    reuseExistingServer: false,
    timeout: 120_000,
    env: { LAB_HTTPS: '0' },
  },
});
