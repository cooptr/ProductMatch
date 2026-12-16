import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // Stand-in for the build-time server URL; tests stub fetch and never reach it.
    env: { VITE_API_BASE_URL: 'http://api.test' },
  },
});
