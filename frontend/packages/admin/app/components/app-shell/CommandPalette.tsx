import { CommandPalette } from "@cloudflare/kumo/components/command-palette";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { CheckIcon, DownloadSimpleIcon, FileCsvIcon, GlobeHemisphereWestIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { downloadCsv, downloadExport, listSites, type SiteKey } from "~/lib/api";
import { setActive, useActiveConnection, useConnections } from "~/lib/connections";
import { type DictKey, LOCALE_LIST, localeFullLabel, setLocale, useLocale, useT } from "~/lib/i18n";

type Command = {
  id: string;
  label: string;
  /** Extra text matched by the search, not shown. */
  keywords?: string;
  icon?: ReactNode;
  trailing?: string;
  mono?: boolean;
  run: () => void;
};

type Group = { id: string; label: string; items: Command[] };

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

/** Ctrl/⌘+K toggles the palette. */
export function useCommandHotkey(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return [open, setOpen];
}

function matches(item: Command, query: string): boolean {
  if (!query) return true;
  const hay = `${item.label} ${item.keywords ?? ""}`.toLowerCase();
  return hay.includes(query.toLowerCase());
}

function filterGroups(groups: Group[], query: string): Group[] {
  const out: Group[] = [];
  for (const group of groups) {
    const items = group.items.filter((item) => matches(item, query));
    if (items.length > 0) out.push({ ...group, items });
  }
  return out;
}

export function CommandPaletteDialog({ open, onOpenChange }: Props) {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const toast = useKumoToastManager();
  const { list, active } = useConnections();
  const activeConn = useActiveConnection();
  const [search, setSearch] = useState("");
  const [sites, setSites] = useState<SiteKey[]>([]);
  // onSelect and the item's onClick both fire for a click — run each command once.
  const fired = useRef(false);

  // Sites are fetched lazily while the palette is open; queries hit server-side search
  // so installations with >500 sites remain searchable from Cmd+K.
  useEffect(() => {
    if (!open) {
      setSearch("");
      return;
    }
    fired.current = false;
    if (!activeConn?.token) {
      setSites([]);
      return;
    }
    let cancelled = false;
    const trimmed = search.trim();
    const timer = window.setTimeout(
      () => {
        listSites({ search: trimmed || undefined, sort: "pv", order: "desc", count: 10 })
          .then((r) => {
            if (!cancelled) setSites(r.data ?? []);
          })
          .catch(() => {
            if (!cancelled) setSites([]);
          });
      },
      trimmed ? 120 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, activeConn, search]);

  const groups = useMemo<Group[]>(() => {
    const go = (id: string, label: DictKey, path: string, icon?: ReactNode): Command => ({
      id,
      label: t(label),
      icon,
      run: () => navigate(path),
    });
    const out: Group[] = [
      {
        id: "nav",
        label: t("nav.overview"),
        items: [
          go("overview", "cmd.go_overview", "/app/overview"),
          go("sites", "cmd.go_sites", "/app/sites"),
          go("logs", "cmd.go_logs", "/app/logs"),
          go("settings", "cmd.go_settings", "/app/settings"),
        ],
      },
      {
        id: "lang",
        label: t("top.language"),
        items: LOCALE_LIST.map((l) => ({
          id: `lang-${l}`,
          label: localeFullLabel(l),
          icon: locale === l ? <CheckIcon /> : null,
          run: () => setLocale(l),
        })),
      },
    ];
    if (list.length > 1) {
      out.push({
        id: "conn",
        label: t("settings.connections"),
        items: list.map((c) => ({
          id: `conn-${c.id}`,
          label: c.name,
          keywords: c.baseUrl,
          icon: c.id === active ? <CheckIcon /> : null,
          run: () => setActive(c.id),
        })),
      });
    }
    if (activeConn?.token) {
      out.push({
        id: "data",
        label: t("settings.data"),
        items: [
          {
            id: "export",
            label: t("cmd.export"),
            icon: <DownloadSimpleIcon />,
            run: () => {
              void downloadExport().catch((err: unknown) => {
                toast.add({
                  title: err instanceof Error ? err.message : t("common.error"),
                  variant: "error",
                });
              });
            },
          },
          {
            id: "export-csv",
            label: t("cmd.export_csv"),
            keywords: "csv sites",
            icon: <FileCsvIcon />,
            run: () => {
              void downloadCsv().catch((err: unknown) => {
                toast.add({
                  title: err instanceof Error ? err.message : t("common.error"),
                  variant: "error",
                });
              });
            },
          },
        ],
      });
    }
    const top = [...sites].sort((a, b) => b.site_pv - a.site_pv).slice(0, 8);
    if (top.length > 0) {
      out.push({
        id: "sites",
        label: t("sites.title"),
        items: top.map((site) => ({
          id: `site-${site.site_key}`,
          label: site.site_key,
          mono: true,
          icon: <GlobeHemisphereWestIcon />,
          trailing: `${site.site_pv.toLocaleString()} PV`,
          run: () => navigate(`/app/sites/${encodeURIComponent(site.site_key)}`),
        })),
      });
    }
    return out;
  }, [t, locale, navigate, toast, list, active, activeConn, sites]);

  const filtered = useMemo(() => filterGroups(groups, search), [groups, search]);

  const fire = (item: Command) => {
    if (fired.current) return;
    fired.current = true;
    onOpenChange(false);
    item.run();
  };

  return (
    <CommandPalette.Root
      open={open}
      onOpenChange={onOpenChange}
      items={filtered}
      value={search}
      onValueChange={setSearch}
      itemToStringValue={(group) => group.label}
      // Groups are filtered above; stop the palette's own matching as well.
      filter={() => true}
      getSelectableItems={(gs) => gs.flatMap((g) => g.items)}
      onSelect={fire}
    >
      <CommandPalette.Input placeholder={t("cmd.placeholder")} />
      <CommandPalette.List>
        <CommandPalette.Results>
          {(group: Group) => (
            <CommandPalette.Group key={group.id} items={group.items}>
              <CommandPalette.GroupLabel>{group.label}</CommandPalette.GroupLabel>
              <CommandPalette.Items>
                {(item: Command) => (
                  <CommandPalette.Item key={item.id} value={item} onClick={() => fire(item)}>
                    <span className="flex flex-1 items-center gap-3">
                      {item.icon && <span className="text-kumo-subtle">{item.icon}</span>}
                      <span className={item.mono ? "font-mono" : undefined}>{item.label}</span>
                      {item.trailing && (
                        <span className="ml-auto text-xs text-kumo-subtle tabular">{item.trailing}</span>
                      )}
                    </span>
                  </CommandPalette.Item>
                )}
              </CommandPalette.Items>
            </CommandPalette.Group>
          )}
        </CommandPalette.Results>
        <CommandPalette.Empty>{t("cmd.no_results")}</CommandPalette.Empty>
      </CommandPalette.List>
      <CommandPalette.Footer>
        <span className="flex items-center gap-2">
          <kbd className="rounded border border-kumo-hairline bg-kumo-base px-1.5 py-0.5 text-xs">↑↓</kbd>
          <span>{t("cmd.hint_navigate")}</span>
        </span>
        <span className="flex items-center gap-2">
          <kbd className="rounded border border-kumo-hairline bg-kumo-base px-1.5 py-0.5 text-xs">↵</kbd>
          <span>{t("cmd.hint_select")}</span>
        </span>
      </CommandPalette.Footer>
    </CommandPalette.Root>
  );
}
