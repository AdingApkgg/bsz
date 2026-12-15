import { expect, test } from "bun:test";
import { dict } from "../app/i18n";
import * as snippets from "../app/snippets";

test("quick start and API alternatives never send users to a live demo or include full page URLs", () => {
  expect(snippets.QUICKSTART_STEP1).toBe('<script defer src="https://bsz.example.com/bsz.js"></script>');
  expect(snippets.QUICKSTART_STEP2).toContain("bsz_page_pv");
  expect(snippets.SPA_AUTO).toContain('data-spa="auto"');
  expect(snippets.SPA_MANUAL).toContain('data-spa="manual"');
  expect(snippets.SILENT).toContain('data-display="none"');
  for (const code of Object.values(snippets)) expect(code).not.toContain("location.href");
  for (const locale of Object.values(dict)) {
    expect(locale.quickstart_step2_text).toContain("busuanzi_value_");
    expect(locale.quickstart_step3_text).toContain("202");
    expect(locale.spa_manual).toContain("window.bsz.track()");
  }
});
