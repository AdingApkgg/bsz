import { Button } from "@cloudflare/kumo/components/button";
import { DropdownMenu } from "@cloudflare/kumo/components/dropdown";
import { useSidebar } from "@cloudflare/kumo/components/sidebar";
import { Toolbar } from "@cloudflare/kumo/components/toolbar";
import { cn } from "@cloudflare/kumo/utils";
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  GearSixIcon,
  ListIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TimerIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { setActive, useConnections } from "~/lib/connections";
import { LOCALE_LIST, localeFullLabel, localeShortLabel, setLocale, useLocale, useT } from "~/lib/i18n";
import { MOD_KEY_LABEL } from "~/lib/platform";
import { refreshNow, setAutoRefresh, useAutoRefresh, useClock } from "~/lib/refresh";

type Props = { onOpenCommand: () => void };

export function TopBar({ onOpenCommand }: Props) {
  const t = useT();
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-kumo-line bg-kumo-canvas px-4">
      {isMobile && (
        <Button
          variant="ghost"
          size="sm"
          shape="square"
          icon={<ListIcon />}
          aria-label={t("nav.menu")}
          title={t("nav.menu")}
          onClick={() => setOpenMobile(true)}
        />
      )}
      <ConnectionMenu />
      {/* Command palette trigger, composed as a single-item Kumo Toolbar so it reads as a search field. */}
      <Toolbar className="min-w-0 max-w-md flex-1">
        <Toolbar.Button
          icon={<MagnifyingGlassIcon />}
          className="w-full justify-start font-normal text-kumo-subtle"
          onClick={onOpenCommand}
        >
          <span className="flex-1 truncate text-left">{t("top.search")}</span>
          <kbd className="rounded border border-kumo-hairline bg-kumo-base px-1.5 py-0.5 font-mono text-xs text-kumo-subtle">
            {MOD_KEY_LABEL}K
          </kbd>
        </Toolbar.Button>
      </Toolbar>
      <RefreshMenu />
      <LanguageMenu />
    </header>
  );
}

function ConnectionMenu() {
  const t = useT();
  const navigate = useNavigate();
  const { list, active } = useConnections();
  const current = list.find((c) => c.id === active) ?? null;

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger>
        <Button variant="secondary" size="sm" className="max-w-[220px]" title={current?.baseUrl}>
          <span
            className={cn("size-2 shrink-0 rounded-full", current ? "bg-kumo-success" : "bg-kumo-inactive")}
          />
          <span className="truncate">{current?.name ?? t("top.no_connection")}</span>
          <CaretDownIcon className="shrink-0 text-kumo-subtle" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" className="w-64">
        {list.map((c) => (
          <DropdownMenu.Item
            key={c.id}
            selected={c.id === active}
            onClick={() => setActive(c.id)}
            className="flex items-center"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{c.name}</span>
              <span className="truncate font-mono text-xs text-kumo-subtle">{c.baseUrl}</span>
            </span>
          </DropdownMenu.Item>
        ))}
        <DropdownMenu.Separator />
        <DropdownMenu.Item icon={<PlusIcon />} onClick={() => navigate("/welcome")}>
          {t("top.add_connection")}
        </DropdownMenu.Item>
        <DropdownMenu.Item icon={<GearSixIcon />} onClick={() => navigate("/app/settings")}>
          {t("settings.connections")}…
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}

function RefreshMenu() {
  const t = useT();
  const { enabled, at } = useAutoRefresh();
  const [spinning, setSpinning] = useState(false);
  const now = useClock(5000);

  useEffect(() => {
    if (!spinning) return;
    const id = setTimeout(() => setSpinning(false), 600);
    return () => clearTimeout(id);
  }, [spinning]);

  const seconds = at === null ? null : Math.max(0, Math.round((now - at) / 1000));
  const stateIcon = <TimerIcon className={enabled ? undefined : "text-kumo-inactive"} />;

  return (
    <div className="flex items-center gap-1">
      {!enabled ? (
        <span className="hidden text-xs text-kumo-subtle tabular md:inline">{t("top.auto_refresh_off")}</span>
      ) : (
        seconds !== null && (
          <span className="hidden text-xs text-kumo-subtle tabular md:inline">
            {seconds < 5 ? t("top.updated_now") : t("top.updated", { n: seconds })}
          </span>
        )
      )}
      <Button
        variant="ghost"
        size="sm"
        shape="square"
        icon={<ArrowsClockwiseIcon className={spinning ? "animate-spin" : undefined} />}
        aria-label={t("top.refresh")}
        title={t("top.refresh")}
        onClick={() => {
          setSpinning(true);
          refreshNow();
        }}
      />
      <DropdownMenu>
        <DropdownMenu.Trigger>
          <Button
            variant="ghost"
            size="sm"
            shape="square"
            icon={stateIcon}
            aria-label={t("top.auto_refresh")}
            title={t("top.auto_refresh")}
          />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="w-72">
          <DropdownMenu.CheckboxItem checked={enabled} onCheckedChange={setAutoRefresh}>
            <span className="flex items-center gap-2">
              <span className="text-kumo-subtle">{stateIcon}</span>
              {t("top.auto_refresh")}
            </span>
          </DropdownMenu.CheckboxItem>
          <div className="px-2 pt-1 pb-1 text-xs text-kumo-subtle">
            {enabled ? t("top.auto_refresh_on") : t("top.auto_refresh_off")}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu>
    </div>
  );
}

function LanguageMenu() {
  const t = useT();
  const locale = useLocale();

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger>
        <Button variant="ghost" size="sm" title={t("top.language")}>
          {localeShortLabel(locale)}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" className="w-40">
        {LOCALE_LIST.map((l) => (
          <DropdownMenu.Item key={l} selected={locale === l} onClick={() => setLocale(l)}>
            {localeFullLabel(l)}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
