import { Sidebar } from "@cloudflare/kumo/components/sidebar";
import { Navigate, Outlet, useLocation } from "react-router";
import { AppSidebar } from "~/components/app-shell/AppSidebar";
import { CommandPaletteDialog, useCommandHotkey } from "~/components/app-shell/CommandPalette";
import { TopBar } from "~/components/app-shell/TopBar";
import { UndoToast } from "~/components/app-shell/UndoToast";
import { useActiveConnection } from "~/lib/connections";

// Console frame: sidebar + toolbar + scrolling page. Every /app/* page
// assumes an active connection; without one, send the user to onboarding.
export default function AppLayout() {
  const active = useActiveConnection();
  const [cmdOpen, setCmdOpen] = useCommandHotkey();
  const { pathname } = useLocation();

  if (!active) return <Navigate to="/welcome" replace />;

  return (
    <Sidebar.Provider className="h-svh">
      <AppSidebar />
      <div className="flex h-svh min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar onOpenCommand={() => setCmdOpen(true)} />
        <main className="min-h-0 flex-1 overflow-y-auto">
          {/* Keyed by path so each page gets its entrance animation. */}
          <div key={pathname} className="route-enter">
            <Outlet />
          </div>
        </main>
      </div>
      <CommandPaletteDialog open={cmdOpen} onOpenChange={setCmdOpen} />
      <UndoToast />
    </Sidebar.Provider>
  );
}
