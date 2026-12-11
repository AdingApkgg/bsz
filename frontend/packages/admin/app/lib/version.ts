// Backend version shown in the sidebar footer: read from the public `GET /`
// of the active connection, which reports the running binary's version.

import { useEffect, useState } from "react";

type BackendInfo = { name?: string; version?: string; admin_enabled?: boolean };

const cache = new Map<string, string | null>();

/** `v0.2.0`, or null while unknown/unreachable. */
export function useBackendVersion(baseUrl: string | undefined): string | null {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!baseUrl) {
      setVersion(null);
      return;
    }
    const cached = cache.get(baseUrl);
    if (cached !== undefined) {
      setVersion(cached);
      return;
    }
    let cancelled = false;
    setVersion(null);
    fetch(`${baseUrl}/`)
      .then((res) => (res.ok ? res.json() : null))
      .then((info: BackendInfo | null) => {
        const next = info?.version ? `v${info.version}` : null;
        cache.set(baseUrl, next);
        if (!cancelled) setVersion(next);
      })
      .catch(() => {
        cache.set(baseUrl, null);
        if (!cancelled) setVersion(null);
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl]);

  return version;
}
