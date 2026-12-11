import { Navigate } from "react-router";
import { useActiveConnection } from "~/lib/connections";

// Entry: straight to the console when a backend is configured, else onboarding.
export default function Index() {
  const active = useActiveConnection();
  return <Navigate to={active ? "/app/overview" : "/welcome"} replace />;
}
