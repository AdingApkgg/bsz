/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend URL the welcome form is pre-filled with. Optional. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
