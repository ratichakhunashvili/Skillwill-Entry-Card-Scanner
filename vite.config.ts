import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** The preview server sends the same headers as the documented hosting setup. */
const headers = JSON.parse(readFileSync(new URL('./security-headers.json', import.meta.url), 'utf8')) as Record<string, string>;

export default defineConfig({
  // Relative base so the build works from any static-hosting sub-path.
  base: './',
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 4173, strictPort: true, headers },
  // No files inlined as data: URLs, which the content security policy would block.
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
