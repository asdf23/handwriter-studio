import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser',
  timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:5175', viewport: { width: 1440, height: 1050 }, launchOptions: { executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } },
  webServer: { command: 'npm run build && npm run preview -- --port 5175', url: 'http://127.0.0.1:5175', reuseExistingServer: false },
});
