/** Server URL, fixed at build time from VITE_API_BASE_URL (validated in vite.config.ts). */
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
