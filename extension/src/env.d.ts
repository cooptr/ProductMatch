/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the ProductMatch server, set at build time (see extension/.env.example). */
  readonly VITE_API_BASE_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
