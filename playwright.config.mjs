import { defineConfig } from '@playwright/test';

const port = 4280;
export default defineConfig({
  testDir: './web/e2e', workers: 1, timeout: 65_000, expect: { timeout: 12_000 },
  use: {
    baseURL: 'http://127.0.0.1:' + port,
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.FLOW_CHROME || undefined,
      args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: { command: 'node web/server.mjs', env: { FLOW_PORT: String(port), TOMTOM_API_KEY: '' },
    url: 'http://127.0.0.1:' + port, timeout: 20000 },
});
