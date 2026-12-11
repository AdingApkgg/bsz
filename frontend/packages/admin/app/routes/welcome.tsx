import { Banner } from "@cloudflare/kumo/components/banner";
import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import { DropdownMenu } from "@cloudflare/kumo/components/dropdown";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Text } from "@cloudflare/kumo/components/text";
import { useKumoToastManager } from "@cloudflare/kumo/components/toast";
import { CheckCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { type FormEvent, useState } from "react";
import { type MetaDescriptor, useNavigate } from "react-router";
import { LogoMark } from "~/lib/brand";
import { activeConnection, addConnection, testConnection, verifyToken } from "~/lib/connections";
import { LOCALE_LIST, localeFullLabel, localeShortLabel, setLocale, t, useLocale, useT } from "~/lib/i18n";

export function meta(): MetaDescriptor[] {
  return [{ title: `Busuanzi · ${t("welcome.no_conn_title")}` }];
}

type TestResult = { ok: boolean; message: string };

export default function Welcome() {
  const t = useT();
  const toast = useKumoToastManager();
  const navigate = useNavigate();
  const locale = useLocale();
  const existing = activeConnection();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);

  async function runTest() {
    const url = baseUrl.trim();
    if (!url) {
      toast.add({ title: t("common.url_required"), variant: "error" });
      return;
    }
    setBusy(true);
    try {
      const ping = await testConnection({ baseUrl: url });
      if (!ping.ok) {
        setTest(ping);
        return;
      }
      setTest(
        token.trim()
          ? await verifyToken({ baseUrl: url, token: token.trim() })
          : { ok: true, message: t("welcome.test_no_token") },
      );
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const url = baseUrl.trim();
    if (!url) {
      toast.add({ title: t("common.url_required"), variant: "error" });
      return;
    }
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      // Keep the raw URL as the label when it does not parse.
    }
    addConnection({ name: name.trim() || host, baseUrl: url, token: token.trim() });
    toast.add({ title: t("common.success"), variant: "success" });
    navigate("/app/overview");
  }

  return (
    <main className="relative min-h-dvh">
      <div className="absolute top-4 right-4 flex items-center gap-2">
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
        {existing && (
          <LinkButton variant="outline" size="sm" href="/app/overview">
            {t("welcome.continue")}
          </LinkButton>
        )}
      </div>

      <div className="mx-auto w-full max-w-xl px-6 pt-20 pb-12">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-10 text-center"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ duration: 0.5, ease: [0.34, 1.56, 0.64, 1] }}
            className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-kumo-brand/15 text-kumo-link"
          >
            <LogoMark className="size-6" />
          </motion.div>
          <h1 className="text-3xl font-semibold text-kumo-strong">{t("welcome.title")}</h1>
          <div className="mt-1">
            <Text variant="secondary" as="p">
              {t("welcome.subtitle")}
            </Text>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
        >
          <LayerCard>
            <form onSubmit={save} className="px-5 py-4">
              <Text variant="heading" size="lg" as="h2">
                {t("welcome.no_conn_title")}
              </Text>
              <div className="mt-1">
                <Text variant="secondary" size="sm" as="p">
                  {t("welcome.no_conn_body")}
                </Text>
              </div>

              <div className="mt-4 flex flex-col gap-3">
                <Input
                  label={t("conn.name")}
                  placeholder="Production"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <Input
                  label={t("conn.base_url")}
                  placeholder="https://bsz.example.com"
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
                <Input
                  label={t("conn.token")}
                  required={false}
                  type="password"
                  placeholder="ADMIN_TOKEN"
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </div>

              {test && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                  className="mt-3"
                >
                  <Banner
                    variant={test.ok ? "default" : "error"}
                    size="sm"
                    icon={test.ok ? <CheckCircleIcon /> : <XCircleIcon />}
                    description={test.message}
                  />
                </motion.div>
              )}

              <div className="mt-4 flex justify-end gap-2 pt-2">
                <Button variant="outline" type="button" disabled={busy} onClick={() => void runTest()}>
                  {busy ? t("common.loading") : t("conn.test")}
                </Button>
                <Button variant="primary" type="submit" disabled={busy || !baseUrl.trim()}>
                  {t("common.save")}
                </Button>
              </div>
            </form>
          </LayerCard>
        </motion.div>

        <div className="mt-8 text-center">
          <Text variant="secondary" size="sm" as="p">
            {t("welcome.deploy_hint")}
          </Text>
          <div className="mt-1 flex items-center justify-center gap-1.5 text-sm text-kumo-subtle">
            <a
              href="https://github.com/AdingApkgg/bsz"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 hover:text-kumo-default"
            >
              GitHub
            </a>
            <span>·</span>
            <a
              href="https://github.com/AdingApkgg/bsz/tree/main/backend"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 hover:text-kumo-default"
            >
              {t("welcome.backend_docs")}
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}
