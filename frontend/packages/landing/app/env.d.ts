/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Canonical origin of the deployed site, without a trailing slash. */
  readonly VITE_SITE_URL?: string;
  /** Backend whose live counters are shown under the hero. Unset hides them. */
  readonly VITE_DEMO_API?: string;
  /** Artalk server. Unset removes the comment section. */
  readonly VITE_ARTALK_SERVER?: string;
  /** Artalk site name (defaults to "Busuanzi"). */
  readonly VITE_ARTALK_SITE_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
