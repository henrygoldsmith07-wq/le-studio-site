/**
 * Offline unit tests for scripts/fetch-github-data.mjs (node:test, no browser).
 *
 * The script hits api.github.com on its own, so these tests replace global
 * fetch inside a child process with canned responses and run the real script
 * against a throwaway directory. No network access is needed or performed.
 *
 *   node tests/fetch-data.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/fetch-github-data.mjs", import.meta.url));

// Child entry point: stub global fetch with the canned scenario, then run the
// real script (which writes data/products.json relative to its cwd).
const HARNESS = `
import { readFileSync } from "node:fs";
const scenario = JSON.parse(readFileSync(process.argv[2], "utf8"));
globalThis.fetch = async (url) => {
  const step = url.includes("/releases/") ? scenario.releases : scenario.repo;
  return new Response(JSON.stringify(step.body ?? null), {
    status: step.status ?? 200,
    headers: { "content-type": "application/json", ...(step.headers ?? {}) },
  });
};
await import(process.env.TARGET_SCRIPT);
`;

const repoBody = (stars) => ({
  html_url: "https://github.com/o/r",
  homepage: null,
  description: "d",
  stargazers_count: stars,
  forks_count: 0,
  open_issues_count: 0,
  pushed_at: "2026-10-01T00:00:00Z",
  archived: false,
  license: null,
});
// Every repo fetch gets the same body; releases answer 404 (no releases).
const scenario = (stars) => ({
  repo: { body: repoBody(stars) },
  releases: { status: 404, body: {} },
});

function withSandbox(fn) {
  const dir = mkdtempSync(join(tmpdir(), "fetch-data-test-"));
  try {
    const fileText = () =>
      existsSync(join(dir, "data", "products.json"))
        ? readFileSync(join(dir, "data", "products.json"), "utf8")
        : null;
    const writeProductsFile = (obj) =>
      writeFileSync(join(dir, "data", "products.json"), JSON.stringify(obj, null, 2) + "\n");
    const run = (scen) => {
      const scenarioFile = join(dir, "scenario.json");
      const harnessFile = join(dir, "harness.mjs");
      writeFileSync(scenarioFile, JSON.stringify(scen));
      writeFileSync(harnessFile, HARNESS);
      const r = spawnSync(process.execPath, [harnessFile, scenarioFile], {
        cwd: dir,
        env: { ...process.env, TARGET_SCRIPT: SCRIPT },
        encoding: "utf8",
      });
      assert.equal(
        r.status,
        0,
        `script exited ${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`
      );
      assert.equal(r.stderr, "", "nothing expected on stderr");
      return r.stdout;
    };
    fn({ run, fileText, writeProductsFile });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("creates data/products.json when none exists", () => {
  withSandbox(({ run, fileText }) => {
    const stdout = run(scenario(3));
    assert.match(stdout, /wrote \d+ entr\(ies\)/);
    const file = JSON.parse(fileText());
    assert.equal(file.source, "api.github.com");
    assert.ok(!Number.isNaN(Date.parse(file.generatedAt)));
    assert.ok(Object.keys(file.products).length >= 1);
    for (const p of Object.values(file.products)) assert.equal(p.stars, 3);
  });
});

test("rewrites the file (fresh generatedAt) when upstream data changes", () => {
  withSandbox(({ run, fileText }) => {
    run(scenario(3));
    const before = fileText();
    const stdout = run(scenario(9));
    assert.match(stdout, /wrote \d+ entr\(ies\)/);
    assert.notEqual(fileText(), before);
    for (const p of Object.values(JSON.parse(fileText()).products)) assert.equal(p.stars, 9);
  });
});

test("leaves the file byte-identical when upstream data is unchanged", () => {
  withSandbox(({ run, fileText }) => {
    run(scenario(3));
    const before = fileText();
    const stdout = run(scenario(3));
    assert.match(stdout, /no changes since/);
    // generatedAt must NOT be bumped: a timestamp-only rewrite makes the
    // freshness workflow commit an empty change on every quiet day.
    assert.equal(fileText(), before);
  });
});

test("a file with a foreign source field is rewritten (not trusted as our output)", () => {
  withSandbox(({ run, fileText, writeProductsFile }) => {
    run(scenario(3));
    const previous = JSON.parse(fileText());
    previous.source = "hand-edited";
    writeProductsFile(previous);
    const stdout = run(scenario(3));
    assert.match(stdout, /wrote \d+ entr\(ies\)/);
    assert.equal(JSON.parse(fileText()).source, "api.github.com");
  });
});
