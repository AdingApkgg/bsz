// Keep the public route independent of the admin connection store and API client.
export type Report = {
  site_key: string;
  pv: number;
  uv: number;
  stats_tz: string;
  daily: { day: string; pv: number; uv: number }[];
};

const bearer = /^[A-Za-z0-9._~+/-]+=*$/;

export function fragmentToken(hash: string): string | null {
  if (!hash.startsWith("#")) return null;
  try {
    const token = decodeURIComponent(hash.slice(1));
    return bearer.test(token) ? token : null;
  } catch {
    return null;
  }
}

function isReport(data: Report | undefined): data is Report {
  return (
    typeof data?.site_key === "string" &&
    typeof data.stats_tz === "string" &&
    Number.isFinite(data.pv) &&
    Number.isFinite(data.uv) &&
    Array.isArray(data.daily) &&
    data.daily.every(
      (row) => typeof row?.day === "string" && Number.isFinite(row.pv) && Number.isFinite(row.uv),
    )
  );
}

export async function fetchReport(
  token: string,
  days: number,
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Report> {
  if (!bearer.test(token) || !Number.isInteger(days) || days < 7 || days > 90)
    throw new Error("Invalid request");
  const response = await request(`/api/report?days=${days}`, {
    headers: { Authorization: `Bearer ${token}` },
    mode: "same-origin",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Report unavailable");
  const body = await response.json();
  if (body?.success !== true || !isReport(body.data)) throw new Error("Report unavailable");
  return body.data;
}
