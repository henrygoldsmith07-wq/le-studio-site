import { test, expect } from "@playwright/test";

/**
 * WCAG 4.1.2: user-interface components must not carry aria-label on
 * elements whose role prohibits naming. A generic div or a pre has no
 * accessible role, so the label is ignored — or worse, flagged — by AT.
 * Verified against axe-core's own bundled element spec (namingProhibited
 * lists div, pre, p, b, span, ...): those elements must not carry it.
 *
 * The source-level counterpart of this rule lives in
 * scripts/validate-meta.mjs so it is also enforced without a browser.
 */
const PROHIBITED = new Set([
  "abbr", "b", "bdi", "bdo", "body", "caption", "cite", "code", "data", "dd", "del",
  "div", "em", "figcaption", "i", "ins", "kbd", "label", "legend", "mark", "p",
  "pre", "q", "rp", "rt", "s", "samp", "small", "span", "strong", "sub", "sup",
  "time", "u", "var",
]);

test("no aria-label on elements whose role prohibits naming", async ({ page }) => {
  await page.goto("/");
  const offenders = await page.evaluate((prohibited) => {
    const out = [];
    for (const el of document.querySelectorAll("[aria-label], [aria-labelledby]")) {
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");
      // An explicit role makes naming legitimate (e.g. role=img on pre).
      if (role) continue;
      if (prohibited.includes(tag)) out.push(`${tag}[aria-label="${el.getAttribute("aria-label")}"]`);
    }
    return out;
  }, [...PROHIBITED]);

  expect(offenders).toEqual([]);
});
