// Snippet strings embedded in the quick-start docs. Kept in one place so every example
// shares the same demo backend URL.

export const BACKEND_URL = import.meta.env.VITE_DEMO_API || "https://your-backend.example.com";

export const RESPONSE_CODE = `{
  "success": true,
  "data": {
    "site_pv": 1234,
    "site_uv": 567,
    "page_pv": 89
  }
}
`;

export const QUICKSTART_STEP1 = `const res = await fetch("${BACKEND_URL}/api", {
  method: "POST",
  credentials: "include",
  headers: { "x-bsz-referer": location.href },
});
`;

export const QUICKSTART_STEP2 = `const { success, data } = await res.json();
// data.site_pv  site total page views
// data.site_uv  site unique visitors
// data.page_pv  current page views
`;

export const QUICKSTART_STEP3 = `document.getElementById("pv").textContent = data.site_pv;
`;

export const EXAMPLE_CODE = `// PV/UV counter — drop into any HTML page
fetch("${BACKEND_URL}/api", {
  method: "POST",
  credentials: "include",
  headers: { "x-bsz-referer": location.href },
})
  .then((r) => r.json())
  .then(({ success, data }) => {
    if (!success) return;
    pv.textContent = data.site_pv;
    uv.textContent = data.site_uv;
  });
`;

export const GET_CODE = `const res = await fetch("${BACKEND_URL}/api", {
  headers: { "x-bsz-referer": "https://your-site.com/page" },
});
const { data } = await res.json();
`;

export const PUT_CODE = `fetch("${BACKEND_URL}/api", {
  method: "PUT",
  credentials: "include",
  headers: { "x-bsz-referer": location.href },
});
`;
