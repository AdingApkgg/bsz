import { index, type RouteConfig, route } from "@react-router/dev/routes";

// `/` and `/welcome` are the onboarding; everything under `/app` shares the
// console layout (sidebar + toolbar) and requires an active connection.
export default [
  index("routes/index.tsx"),
  route("welcome", "routes/welcome.tsx"),
  route("share", "routes/share.tsx"),
  route("app", "routes/app.tsx", [
    index("routes/app-index.tsx"),
    route("overview", "routes/app-overview.tsx"),
    route("sites", "routes/app-sites.tsx"),
    route("sites/:siteKey", "routes/app-site.tsx"),
    route("logs", "routes/app-logs.tsx"),
    route("settings", "routes/app-settings.tsx"),
  ]),
] satisfies RouteConfig;
