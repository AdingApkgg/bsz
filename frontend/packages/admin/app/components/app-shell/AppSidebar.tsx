import { Sidebar, useSidebar } from "@cloudflare/kumo/components/sidebar";
import { cn } from "@cloudflare/kumo/utils";
import {
  ActivityIcon,
  GearSixIcon,
  GithubLogoIcon,
  GlobeHemisphereWestIcon,
  SquaresFourIcon,
} from "@phosphor-icons/react";
import { useLocation } from "react-router";
import { LogoMark } from "~/lib/brand";
import { useActiveConnection } from "~/lib/connections";
import { type DictKey, useT } from "~/lib/i18n";
import { useBackendVersion } from "~/lib/version";

const NAV: ReadonlyArray<{ path: string; label: DictKey; icon: typeof SquaresFourIcon }> = [
  { path: "/app/overview", label: "nav.overview", icon: SquaresFourIcon },
  { path: "/app/sites", label: "nav.sites", icon: GlobeHemisphereWestIcon },
  { path: "/app/logs", label: "nav.logs", icon: ActivityIcon },
  { path: "/app/settings", label: "nav.settings", icon: GearSixIcon },
];

export function AppSidebar() {
  const t = useT();
  const { pathname } = useLocation();
  const { open } = useSidebar();
  const active = useActiveConnection();
  const version = useBackendVersion(active?.baseUrl);

  return (
    <Sidebar>
      <Sidebar.Header className="gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-kumo-brand/15 text-kumo-link">
          <LogoMark className="size-4" />
        </span>
        <span className="truncate text-base font-medium text-kumo-strong">Busuanzi</span>
      </Sidebar.Header>
      <Sidebar.Content>
        <Sidebar.Group>
          <Sidebar.Menu>
            {NAV.map((item) => {
              const isActive = pathname === item.path || pathname.startsWith(`${item.path}/`);
              return (
                <Sidebar.MenuButton
                  key={item.path}
                  icon={item.icon}
                  active={isActive}
                  href={item.path}
                  tooltip={t(item.label)}
                >
                  {t(item.label)}
                </Sidebar.MenuButton>
              );
            })}
          </Sidebar.Menu>
        </Sidebar.Group>
      </Sidebar.Content>
      <Sidebar.Footer>
        {open && (
          <span className="flex min-w-0 items-center gap-1 text-xs text-kumo-subtle">
            {version && <span className="tabular">{version}</span>}
            <a
              href="https://github.com/AdingApkgg/bsz"
              target="_blank"
              rel="noopener noreferrer"
              className={cn("inline-flex items-center gap-1 hover:text-kumo-default", version && "ml-1")}
            >
              <GithubLogoIcon />
              GitHub
            </a>
          </span>
        )}
        <Sidebar.Trigger className="ml-auto" />
      </Sidebar.Footer>
    </Sidebar>
  );
}
