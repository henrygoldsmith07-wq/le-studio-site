import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  // Keep node:test unit tests out of Playwright's collection: its default
  // testMatch also matches *.test.mjs, and importing that file would run the
  // unit suite inside Playwright's process.
  testIgnore: "**/*.test.mjs",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/serve.mjs 4173",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: !process.env.CI,
    timeout: 20000,
  },
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: "disabled" },
  },
});
