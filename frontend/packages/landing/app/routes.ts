import { type RouteConfig, route } from "@react-router/dev/routes";

// One optional-splat route serves every locale: `/` is zh, `/en` and `/ja`
// the others, and its splat catches stray paths (redirected home by the page).
// Keeping it a single route means switching language only changes the URL and
// the strings — components stay mounted.
// (`/*` alone does not match the apex when nested under the root route.)
export default [route("/*?", "routes/home.tsx")] satisfies RouteConfig;
