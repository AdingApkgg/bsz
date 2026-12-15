// Never direct pasted examples at the live demo. Serve the script alongside the public API.
const BACKEND_URL = "https://bsz.example.com";

export const QUICKSTART_STEP1 = `<script defer src="${BACKEND_URL}/bsz.js"></script>`;
export const QUICKSTART_STEP2 = `PV <span id="bsz_site_pv">-</span>
UV <span id="bsz_site_uv">-</span>
Page PV <span id="bsz_page_pv">-</span>`;
export const SILENT = `<script defer src="${BACKEND_URL}/bsz.js" data-display="none"></script>`;
export const SPA_AUTO = `<script defer src="${BACKEND_URL}/bsz.js" data-spa="auto"></script>`;
export const SPA_MANUAL = `<script defer src="${BACKEND_URL}/bsz.js" data-spa="manual"></script>`;

export const RESPONSE_CODE = `{
  "success": true,
  "data": {
    "site_pv": 1234,
    "site_uv": 567,
    "page_pv": 89
  }
}`;

export const EXAMPLE_CODE = `const res = await fetch("${BACKEND_URL}/api", {
  method: "POST",
  credentials: "include",
  referrerPolicy: "origin",
  redirect: "error",
  headers: { "x-bsz-referer": location.origin + location.pathname },
});
if (res.status === 200) {
  const { success, data } = await res.json();
  const pv = document.getElementById("bsz_site_pv");
  if (success && pv) pv.textContent = data.site_pv;
}`;

export const GET_CODE = `const res = await fetch("${BACKEND_URL}/api", {
  cache: "no-store",
  credentials: "omit",
  referrerPolicy: "no-referrer",
  headers: { "x-bsz-referer": "https://your-site.com/page" },
});
const { data } = await res.json();`;

export const PUT_CODE = `fetch("${BACKEND_URL}/api", {
  method: "PUT",
  credentials: "include",
  referrerPolicy: "origin",
  redirect: "error",
  headers: { "x-bsz-referer": location.origin + location.pathname },
});`;
