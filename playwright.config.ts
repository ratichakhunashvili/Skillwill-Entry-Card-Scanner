import { defineConfig } from '@playwright/test';

const server = (mode: string, port: number) => ({
  command: `npx vite build --mode ${mode} --outDir dist-${mode} && npx vite preview --mode ${mode} --outDir dist-${mode} --port ${port}`,
  url: `http://localhost:${port}`,
  reuseExistingServer: false,
  timeout: 180_000,
});

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4174',
    // Uses the installed Chrome, the browser the station will run.
    channel: 'chrome',
    viewport: { width: 1366, height: 657 },
    permissions: ['camera'],
  },
  projects: [
    { name: 'chrome' },
    // Edge is the other station browser: the workflow checks run there too.
    { name: 'edge', use: { channel: 'msedge' }, testMatch: /(flow|camera|privacy|placement|google)\.spec\.ts/ },
  ],
  webServer: [server('e2e', 4174), server('e2egoogle', 4175)],
});
