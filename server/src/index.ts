import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ConfigError, describeConfig, loadConfig } from './config.js';
import { createServices } from './services.js';

// Local development: read server/.env when present. Deployed environments set real env vars.
try {
  process.loadEnvFile('.env');
} catch {
  // No .env file: fine.
}

let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(`[productmatch] ${err.message}`);
    process.exit(1);
  }
  throw err;
}

const app = createApp(config, createServices(config));
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (addr) => {
  console.log(`[productmatch] listening on http://${config.host}:${addr.port} ${describeConfig(config)}`);
  if (config.mode === 'mock') {
    console.warn('[productmatch] MOCK_MODE is on: every answer is fixture data and is labelled as such.');
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
