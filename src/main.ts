import '@fontsource-variable/noto-sans-georgian';
import './ui/styles.css';
import { App } from './app';
import { config } from './config';
import { GoogleAdapter } from './save/google';
import { MockAdapter } from './save/mock';
import type { SaveAdapter } from './save/types';

async function boot(): Promise<void> {
  let simulate = false;
  // Written out in full so that production builds drop the simulator entirely.
  if (import.meta.env.DEV || import.meta.env.VITE_ENABLE_SIM === 'true') {
    simulate = new URLSearchParams(location.search).has('sim');
    if (simulate) await (await import('./sim/install')).installSim();
  }

  let adapter: SaveAdapter;
  // Simulated cards are never written to a real sheet.
  if (config.googleClientId && config.deploymentId && !simulate) {
    const google = new GoogleAdapter({ clientId: config.googleClientId, deploymentId: config.deploymentId });
    google.load().catch(() => console.warn('Google sign-in library could not be loaded'));
    adapter = google;
  } else {
    const mock = new MockAdapter();
    if (simulate) (window as unknown as { __mock: MockAdapter }).__mock = mock;
    adapter = mock;
  }

  if (config.logoUrl) {
    const logo = document.getElementById('logo') as HTMLImageElement;
    logo.onload = () => { logo.hidden = false; };
    logo.src = config.logoUrl;
  }
  new App(adapter);
}

void boot();
