/**
 * Offline tests for scripts/capture-screenshots.mjs (node:test, no browser).
 *
 * The capture itself needs Playwright's chromium, which cannot launch in
 * every environment. Argument validation, however, runs before any browser
 * is started and must reject a broken invocation in milliseconds with the
 * house one-line usage error — exactly what these tests pin.
 *
 *   node tests/capture-screenshots.test.mjs    (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/capture-screenshots.mjs", import.meta.url));

const run = (...args) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 20000 });

test("--only without a value is a usage error, not an undefined.split() crash", () => {
  const r = run("--only");
  assert.equal(r.status, 1, `must exit 1 (got ${r.status})\nstderr:\n${r.stderr}`);
  assert.match(r.stderr, /--only needs a comma-separated list of home, arena, vocab/);
  assert.doesNotMatch(r.stderr, /TypeError|Cannot read properties/, "must not leak a raw stack trace");
  assert.doesNotMatch(r.stderr, /browserType\.launch/, "must fail before any browser launch");
});

test("an unknown --only name is rejected before launching a browser", () => {
  // An unknown name used to launch chromium first and only then report that
  // it had captured nothing — tens of seconds wasted, and if the browser
  // itself cannot start, a raw launch error masks the actual argument bug.
  const r = run("--only", "bogus");
  assert.equal(r.status, 1, `must exit 1 (got ${r.status})\nstderr:\n${r.stderr}`);
  assert.match(r.stderr, /--only needs a comma-separated list/);
  assert.doesNotMatch(r.stderr, /browserType\.launch/, "must fail before any browser launch");
});

test("an unknown name inside a list is rejected too", () => {
  const r = run("--only", "home,nope");
  assert.equal(r.status, 1, `must exit 1 (got ${r.status})\nstderr:\n${r.stderr}`);
  assert.match(r.stderr, /--only needs a comma-separated list/);
});
