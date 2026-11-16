import { defineConfig } from "@playwright/test";

// Allow an alternate port so tests can run alongside other local servers on
// the same machine (e.g. PORT=4193 npm test) without reusing a foreign app.
const PORT = Number(process.env.PORT ?? 4173);
const ORIGIN = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: ORIGIN,
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `node scripts/serve.mjs ${PORT}`,
    url: `${ORIGIN}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 20000,
  },
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: "disabled" },
  },
});
