// Self-host next to /api. Classic deferred script; the first inclusion owns this document.
(() => {
  const installed = Symbol.for("bsz.js.installed");
  const script = document.currentScript;
  if (window[installed] || !script?.src || !/^https?:$/.test(location.protocol)) return;
  let src;
  try {
    src = new URL(script.src);
  } catch {
    return;
  }
  if (!/^https?:$/.test(src.protocol) || src.username || src.password) return;
  const api = new URL("api", src).href;
  const { spa, display } = script.dataset;
  if (spa && spa !== "auto" && spa !== "manual") return;
  const silent = display === "none";
  const fields = ["site_pv", "site_uv", "page_pv"];
  let lastPage;
  let revision = 0;

  // A persistent SPA footer must not show the last page's PV after a failed navigation.
  const pageFields = [];
  function fill(node, key, value) {
    if (!node) return;
    if (spa && key === "page_pv") pageFields.push({ node, value, placeholder: node.textContent });
    node.textContent = value;
  }

  function render(data) {
    if (!fields.every((key) => Number.isSafeInteger(data?.[key]) && data[key] >= 0)) return;
    for (const key of fields) {
      const value = String(data[key]);
      fill(document.getElementById(`bsz_${key}`), key, value);
      const legacy = document.getElementById(`busuanzi_value_${key}`);
      if (!legacy) continue;
      fill(legacy, key, value);
      const wrapper = document.getElementById(`busuanzi_container_${key}`);
      if (wrapper) {
        wrapper.hidden = false;
        wrapper.style.display = "inline";
      }
    }
  }

  async function report(page, id) {
    try {
      for (const { node, value, placeholder } of pageFields) {
        if (node.textContent === value) node.textContent = placeholder;
      }
      pageFields.length = 0;
      const res = await fetch(api, {
        method: silent ? "PUT" : "POST",
        credentials: "include",
        redirect: "error",
        referrerPolicy: "origin",
        headers: { "x-bsz-referer": page },
      });
      // 202 is already queued. Never issue another write, even after a transport failure.
      if (silent || res.status !== 200) return;
      const body = await res.json();
      if (id === revision && page === location.origin + location.pathname && body?.success === true) {
        render(body.data);
      }
    } catch {
      // Analytics must not interrupt navigation or leak the visitor URL to the console.
    }
  }

  function track() {
    const page = location.origin + location.pathname;
    if (page === lastPage) return;
    lastPage = page;
    void report(page, ++revision);
  }

  window[installed] = true;
  if (spa === "manual") {
    // Let the router decide when a page is committed, including the initial page.
    if (window.bsz == null) window.bsz = { track };
    return;
  }
  if (spa === "auto") {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function (...args) {
        const result = original.apply(this, args);
        track();
        return result;
      };
    }
    window.addEventListener("popstate", track);
  }
  track();
})();
