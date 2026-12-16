import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * The server URL is a build-time setting (VITE_API_BASE_URL), never hard-coded:
 *   - `vite build` (production) requires it, and it must be https unless it points at localhost.
 *   - `vite build --mode development` reads extension/.env.development (http://localhost:3000).
 * The manifest is generated with that origin in host_permissions.
 */
function apiBaseUrl(mode: string): string {
  const env = loadEnv(mode, __dirname, 'VITE_');
  const raw = (env.VITE_API_BASE_URL ?? '').trim();
  if (!raw) {
    throw new Error(
      `VITE_API_BASE_URL is not set for mode "${mode}". ` +
        'Set it to your deployed server, e.g. VITE_API_BASE_URL=https://productmatch-xxxx.a.run.app npm run build -w extension, ' +
        'or use `npm run build:local -w extension` for a localhost build.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`VITE_API_BASE_URL is not a valid URL: "${raw}"`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error(`VITE_API_BASE_URL must use https (http is only allowed for localhost): "${raw}"`);
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function manifestPlugin(apiBase: string): Plugin {
  return {
    name: 'productmatch-manifest',
    generateBundle(_options, bundle) {
      // The content script is injected with chrome.scripting.executeScript as a classic script, so it
      // must not import shared chunks or export anything.
      const extractor = bundle['content/extractor.js'];
      if (extractor?.type === 'chunk' && (extractor.imports.length > 0 || extractor.exports.length > 0)) {
        this.error('content/extractor.js must be self-contained (no imports/exports); keep its imports type-only.');
      }
      const template = readFileSync(resolve(__dirname, 'manifest.json'), 'utf8');
      const manifest = JSON.parse(template.replace('__API_ORIGIN__', new URL(apiBase).origin));
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: `${JSON.stringify(manifest, null, 2)}\n` });
    },
  };
}

export default defineConfig(({ mode }) => {
  const apiBase = apiBaseUrl(mode);
  return {
    define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBase) },
    plugins: [manifestPlugin(apiBase)],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          sidepanel: resolve(__dirname, 'sidepanel.html'),
          'background/service-worker': resolve(__dirname, 'src/background/service-worker.ts'),
          'content/extractor': resolve(__dirname, 'src/content/extractor.ts'),
        },
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
});
