import { defineConfig } from '@playwright/test';

/** Settings for the two test builds. Shell values beat any .env file, so a real .env.local never reaches a test. */
const simulated = { VITE_ENABLE_SIM: 'true', VITE_GOOGLE_CLIENT_ID: '', VITE_APPS_SCRIPT_DEPLOYMENT_ID: '', VITE_LOGO_URL: '' };
const google = {
  VITE_ENABLE_SIM: '', VITE_LOGO_URL: '',
  VITE_GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', VITE_APPS_SCRIPT_DEPLOYMENT_ID: 'test-deployment',
};

const server = (mode: string, port: number, env: Record<string, string>) => ({
  env,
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
  webServer: [server('e2e', 4174, simulated), server('e2egoogle', 4175, google)],
});
