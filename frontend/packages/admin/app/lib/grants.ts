export type GrantKind = "share" | "read";
export type Grant = {
  id: number;
  site_key: string;
  kind: GrantKind;
  created_at: string;
  expires_at: string;
};
export type IssuedGrant = Pick<Grant, "id" | "expires_at"> & { token: string };

export function grantListPath(siteKey: string): string {
  return `/grants?${new URLSearchParams({ site_key: siteKey })}`;
}

export function grantDays(raw: string): number | null {
  const days = Number(raw);
  return /^\d+$/.test(raw) && days >= 1 && days <= 365 ? days : null;
}

/** The public route can only reach this origin's root /api/report. */
export function shareUrl(baseUrl: string, origin: string, sharePath: string, token: string): string | null {
  try {
    if (new URL(baseUrl || "/", origin).href !== `${origin}/`) return null;
    const url = new URL(sharePath, origin);
    if (url.origin !== origin || url.search || url.hash) return null;
    url.hash = encodeURIComponent(token);
    return url.href;
  } catch {
    return null;
  }
}
