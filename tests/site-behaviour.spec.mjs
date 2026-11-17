import { test, expect } from "@playwright/test";

// The page is static HTML; these guard the two progressive-enhancement
// behaviours in assets/app.js and the external links that carry the journeys.

test("live product status renders from products.json", async ({ page }) => {
  const fixture = {
    products: {
      "henrygoldsmith07-wq/french-practice": {
        repo: "henrygoldsmith07-wq/french-practice",
        url: "https://github.com/henrygoldsmith07-wq/french-practice",
        stars: 0,
        pushedAt: "2026-11-16T00:00:00Z",
        archived: false,
      },
      "henrygoldsmith07-wq/solstice-calendar": {
        repo: "henrygoldsmith07-wq/solstice-calendar",
        url: "https://github.com/henrygoldsmith07-wq/solstice-calendar",
        stars: 12,
        pushedAt: "2026-11-10T00:00:00Z",
        archived: false,
      },
    },
  };
  await page.route("**/data/products.json", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture) })
  );
  await page.goto("/");
  for (const repo of Object.keys(fixture.products)) {
    await expect(page.locator(`[data-live-repo="${repo}"]`).first()).toContainText(/updated|archived/);
  }
  await expect(
    page.locator('[data-live-repo="henrygoldsmith07-wq/solstice-calendar"]').first()
  ).toContainText("★ 12");
});

test("a failed data fetch degrades silently", async ({ page }) => {
  await page.route("**/data/products.json", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "nope" })
  );
  await page.goto("/");
  const nodes = page.locator("[data-live-repo]");
  for (let i = 0; i < (await nodes.count()); i++) await expect(nodes.nth(i)).toBeEmpty();
});

test("issue counts use correct singular and plural text", async ({ browser }) => {
  for (const count of [1, 2]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const fixture = {
      products: {
        "henrygoldsmith07-wq/french-practice": {
          repo: "henrygoldsmith07-wq/french-practice",
          url: "https://github.com/henrygoldsmith07-wq/french-practice",
          stars: 0,
          pushedAt: "2026-11-16T00:00:00Z",
          openIssues: count,
          archived: false,
        },
      },
    };
    await page.route("**/data/products.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture) })
    );
    await page.goto("/");
    const line = page.locator('[data-live-repo="henrygoldsmith07-wq/french-practice"]').first();
    const text = await line.textContent();
    if (count === 1) {
      expect(text).toContain("1 open issue");
      expect(text).not.toContain("1 open issues");
    } else {
      expect(text).toContain("2 open issues");
      expect(text).not.toMatch(/2 open issue(?!s)/);
    }
    await context.close();
  }
});

test("FAQ summaries show a disclosure affordance", async ({ page }) => {
  await page.goto("/");
  const summary = page.locator("#faq summary").first();
  const closed = await summary.evaluate((el) => {
    const s = getComputedStyle(el, "::after");
    return { width: s.width, border: s.borderRightWidth, transform: s.transform };
  });
  expect(parseFloat(closed.width)).toBeGreaterThan(0);
  expect(parseFloat(closed.border)).toBeGreaterThan(0);
  await summary.focus();
  await page.keyboard.press("Enter"); // keyboard users must be able to open it
  await page.waitForTimeout(250); // allow the chevron transition
  expect(await summary.evaluate((el) => el.closest("details").open)).toBe(true);
  const opened = await summary.evaluate((el) => getComputedStyle(el, "::after").transform);
  expect(opened).not.toBe(closed.transform);
});

test("no horizontal overflow at narrow viewports", async ({ browser }) => {
  for (const width of [240, 320, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await context.newPage();
    await page.goto("/");
    const sizes = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(sizes.scroll, `viewport ${width}px`).toBeLessThanOrEqual(sizes.viewport);
    await context.close();
  }
});

test("mobile navigation keeps its CTA and anchor targets usable", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/");
  const cta = await page.evaluate(() => {
    const nav = document.querySelector("header nav");
    const el = nav.querySelector("a.cta");
    const n = nav.getBoundingClientRect(), c = el.getBoundingClientRect();
    return {
      width: c.width,
      visible: Math.min(n.right, c.right) - Math.max(n.left, c.left),
    };
  });
  expect(cta.visible).toBeGreaterThanOrEqual(cta.width - 2);
  const heights = await page.evaluate(() =>
    [...document.querySelectorAll("footer a")].map((a) => a.getBoundingClientRect().height)
  );
  for (const h of heights) expect(h).toBeGreaterThanOrEqual(24);
  await page.locator('header nav a[href="#roadmap"]').click();
  await page.waitForTimeout(600);
  const anchor = await page.evaluate(() => ({
    headerBottom: document.querySelector("header").getBoundingClientRect().bottom,
    targetTop: document.querySelector("#roadmap").getBoundingClientRect().top,
  }));
  expect(anchor.targetTop).toBeGreaterThanOrEqual(anchor.headerBottom);
  await context.close();
});

test("baseline security headers are present", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response.headers();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["permissions-policy"]).toContain("camera=()");
});

test("analytics opt-in loads cookieless Plausible and forwards CTAs", async ({ page }) => {
  await page.route("**/data/analytics.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "plausible", domain: "example.com", cookieless: true }),
    })
  );
  await page.route("https://plausible.io/js/script.manual.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: "window.__calls=[];window.plausible=function(){window.__calls.push(Array.from(arguments));};",
    })
  );
  await page.goto("/");
  await page.waitForFunction(() => Array.isArray(window.__calls) && window.__calls.length > 0);
  const scriptAttrs = await page.evaluate(() => {
    const s = document.querySelector('script[src*="plausible.io"]');
    return s && { domain: s.getAttribute("data-domain"), api: s.getAttribute("data-api") };
  });
  expect(scriptAttrs).toEqual({ domain: "example.com", api: "https://plausible.io/api/event" });
  expect(await page.evaluate(() => window.__calls[0][0])).toBe("pageview");
  await page.locator('[data-cta="hero-explore"]').click();
  const calls = await page.evaluate(() => window.__calls);
  expect(calls.some((c) => c[0] === "CTA" && c[1]?.props?.cta === "hero-explore")).toBe(true);
});

test("analytics stays off when cookieless is false", async ({ page }) => {
  await page.route("**/data/analytics.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "plausible", domain: "example.com", cookieless: false }),
    })
  );
  const requests = [];
  page.on("request", (r) => { if (r.url().includes("plausible.io")) requests.push(r.url()); });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(requests).toEqual([]);
});

test("analytics stays off by default", async ({ page }) => {
  const analyticsRequests = [];
  page.on("request", (r) => {
    if (r.url().includes("plausible.io")) analyticsRequests.push(r.url());
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(analyticsRequests).toEqual([]);
  expect(await page.evaluate(() => typeof window.plausible)).toBe("undefined");
});

const RETIRED_HOSTS = [
  "claude-code-alpha-nine.vercel.app",
  "claude-code-5crn.vercel.app",
  "revise-site-henrygoldsmith07-9188s-projects.vercel.app",
  "forq-site-henrygoldsmith07-9188s-projects.vercel.app",
  "daily-debate-site-henrygoldsmith07-9188s-projects.vercel.app",
  "reflect-site-henrygoldsmith07-9188s-projects.vercel.app",
];

test("CTAs use https and never point at retired hosts", async ({ page }) => {
  await page.goto("/");
  const hrefs = await page.locator("[data-cta]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("href"))
  );
  expect(hrefs.length).toBeGreaterThanOrEqual(10);
  for (const href of hrefs) {
    expect(href).toBeTruthy();
    if (/^https?:/i.test(href)) expect(href).toMatch(/^https:/i);
    for (const host of RETIRED_HOSTS) expect(href).not.toContain(host);
  }
});
