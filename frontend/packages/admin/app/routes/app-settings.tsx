import { Badge } from "@cloudflare/kumo/components/badge";
import { Banner } from "@cloudflare/kumo/components/banner";
import { Button } from "@cloudflare/kumo/components/button";
import { Empty } from "@cloudflare/kumo/components/empty";
import { InlineCopyText } from "@cloudflare/kumo/components/inline-copy-text";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { KeyIcon, PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import type { MetaDescriptor } from "react-router";
import { PageHeader } from "~/components/app-shell/PageHeader";
import { ConnectionDialog } from "~/components/settings/ConnectionDialog";
import { ExportSection, ImportSection } from "~/components/settings/DataTools";
import { SitemapSync } from "~/components/settings/SitemapSync";
import { type Connection, setActive, useActiveConnection, useConnections } from "~/lib/connections";
import { LOCALE_LIST, localeFullLabel, setLocale, t, useLocale, useT } from "~/lib/i18n";

export function meta(): MetaDescriptor[] {
  return [{ title: `${t("settings.title")} · Busuanzi` }];
}

export default function Settings() {
  const t = useT();
  const conn = useActiveConnection();

  return (
    <div className="page flex flex-col gap-6">
      <PageHeader
        title={t("settings.title")}
        crumbs={[{ label: t("settings.title") }]}
        description={
          conn && (
            <>
              {conn.name} · <Text as="code">{conn.baseUrl}</Text>
            </>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <ConnectionsCard />
          <DataCard />
        </div>
        <div className="space-y-6">
          <AppearanceCard />
        </div>
      </div>
    </div>
  );
}

function ConnectionsCard() {
  const t = useT();
  const { list, active } = useConnections();
  // `target` outlives the open state so the closing dialog keeps showing the connection it edited.
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Connection | null>(null);

  function openDialog(connection: Connection | null) {
    setTarget(connection);
    setOpen(true);
  }

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <Text variant="heading" as="h2">
            {t("settings.connections")}
          </Text>
          <Text variant="secondary" size="sm" as="p">
            {t("settings.connections_hint")}
          </Text>
        </div>
        <Button variant="primary" size="sm" icon={<PlusIcon />} onClick={() => openDialog(null)}>
          {t("settings.add")}
        </Button>
      </div>

      {list.length === 0 ? (
        <Empty size="sm" title={t("settings.no_connections")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((c) => {
            const isActive = c.id === active;
            return (
              <li
                key={c.id}
                className="flex flex-col gap-3 rounded-md bg-kumo-tint p-3 ring ring-kumo-line sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Text variant="body" size="sm" bold truncate as="span">
                      {c.name}
                    </Text>
                    {isActive && <Badge>{t("conn.active")}</Badge>}
                    {c.token && <KeyIcon className="size-3 text-kumo-subtle" aria-label={t("conn.token")} />}
                  </div>
                  <div className="truncate" title={c.baseUrl}>
                    <InlineCopyText
                      variant="mono-secondary"
                      value={c.baseUrl}
                      labels={{ copyAction: t("copy.action"), copied: t("copy.copied") }}
                    >
                      {c.baseUrl}
                    </InlineCopyText>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {!isActive && (
                    <Button size="sm" variant="ghost" onClick={() => setActive(c.id)}>
                      {t("conn.activate")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => openDialog(c)}>
                    {t("common.edit")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConnectionDialog open={open} connection={target} onOpenChange={setOpen} />
    </LayerCard>
  );
}

function DataCard() {
  const t = useT();
  const conn = useActiveConnection();

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <Text variant="heading" as="h2">
        {t("settings.data")}
      </Text>
      {conn?.token ? (
        <div className="flex flex-col gap-6">
          <ExportSection />
          <hr className="border-kumo-line" />
          <ImportSection />
          <hr className="border-kumo-line" />
          <SitemapSync />
        </div>
      ) : (
        <Banner variant="alert" title={t("settings.no_admin_token_hint")} />
      )}
    </LayerCard>
  );
}

function AppearanceCard() {
  const t = useT();
  const locale = useLocale();

  return (
    <LayerCard className="flex flex-col gap-4 p-5">
      <Text variant="heading" as="h2">
        {t("settings.appearance")}
      </Text>
      <Text variant="secondary" size="xs" as="p">
        {t("top.language")}
      </Text>
      <div className="flex flex-wrap gap-2">
        {LOCALE_LIST.map((l) => (
          <Button
            key={l}
            size="sm"
            variant={locale === l ? "primary" : "outline"}
            aria-pressed={locale === l}
            onClick={() => setLocale(l)}
          >
            {localeFullLabel(l)}
          </Button>
        ))}
      </div>
    </LayerCard>
  );
}
