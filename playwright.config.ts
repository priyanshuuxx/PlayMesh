import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4189', channel: 'chrome', trace: 'retain-on-failure' },
  webServer: {
    command: 'node --import tsx tests/browser-server.ts',
    url: 'http://127.0.0.1:4189/api/health',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
