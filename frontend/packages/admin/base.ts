// Deploy path of the console. The default is the domain root ("/"); set
// BASE_PATH=/dash to publish under a sub-path (nginx `location /dash/`).
// Shared by vite.config.ts (asset URLs), react-router.config.ts (router
// basename) and scripts/postbuild.ts (Cloudflare `_redirects`) so they agree.
const subPath = (process.env.BASE_PATH ?? "/").replace(/^\/+|\/+/g, "");

/**
 * `/` or `/dash/`. Used as both the Vite `base` and the React Router
 * `basename`: they must be identical (React Router requires `basename` to
 * start with Vite's `base`), Vite needs the trailing slash for asset URLs.
 */
export const VITE_BASE = subPath ? `/${subPath}/` : "/";
export const ROUTER_BASENAME = VITE_BASE;
