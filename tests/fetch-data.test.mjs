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
  if (step.raw !== undefined) {
    // Deliberately non-JSON (or malformed JSON) body, like a captive portal
    // or a broken proxy would return with HTTP 200.
    return new Response(step.raw, {
      status: step.status ?? 200,
      headers: { "content-type": step.contentType ?? "application/json", ...(step.headers ?? {}) },
    });
  }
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
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    };
    fn({ dir, run, fileText, writeProductsFile });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("creates data/products.json when none exists", () => {
  withSandbox(({ run, fileText }) => {
    const out = run(scenario(3));
    assert.equal(out.status, 0, `script exited ${out.status}\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.equal(out.stderr, "", "nothing expected on stderr");
    assert.match(out.stdout, /wrote \d+ entr\(ies\)/);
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
    const out = run(scenario(9));
    assert.equal(out.status, 0, `script exited ${out.status}\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.equal(out.stderr, "", "nothing expected on stderr");
    assert.match(out.stdout, /wrote \d+ entr\(ies\)/);
    assert.notEqual(fileText(), before);
    for (const p of Object.values(JSON.parse(fileText()).products)) assert.equal(p.stars, 9);
  });
});

test("leaves the file byte-identical when upstream data is unchanged", () => {
  withSandbox(({ run, fileText }) => {
    run(scenario(3));
    const before = fileText();
    const out = run(scenario(3));
    assert.equal(out.status, 0, `script exited ${out.status}\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.equal(out.stderr, "", "nothing expected on stderr");
    assert.match(out.stdout, /no changes since/);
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
    const out = run(scenario(3));
    assert.equal(out.status, 0, `script exited ${out.status}\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.equal(out.stderr, "", "nothing expected on stderr");
    assert.match(out.stdout, /wrote \d+ entr\(ies\)/);
    assert.equal(JSON.parse(fileText()).source, "api.github.com");
  });
});

test("a 200 body that is not JSON fails the run instead of being written as product data", () => {
  withSandbox(({ run }) => {
    // A captive portal or broken proxy can answer 200 with an HTML page.
    // Previously r.json() rejected and the repo was treated as failed, but a
    // JSON-shaped non-object payload sailed through; both must fail loudly.
    const out = run({ repo: { raw: "<html>portals love this</html>" }, releases: { status: 404, body: {} } });
    assert.equal(out.status, 1, `expected failure, got:\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.match(out.stderr, /unexpected payload|Unexpected token/, "the failure must name the bad payload");
  });
});

test("a 200 JSON payload of the wrong shape fails the run instead of being written", () => {
  withSandbox(({ run, fileText }) => {
    for (const bad of [[1, 2, 3], null, "ok", 42]) {
      const out = run({ repo: { body: bad }, releases: { status: 404, body: {} } });
      assert.equal(out.status, 1, `a ${JSON.stringify(bad)} payload must fail\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
      assert.match(out.stderr, /unexpected payload: expected a JSON object/);
    }
    assert.equal(fileText(), null, "no data/products.json may be written from rejected payloads");
  });
});

test("a release API failure is reported instead of being mistaken for no release", () => {
  withSandbox(({ run, fileText }) => {
    const out = run({ repo: { body: repoBody(3) }, releases: { status: 503, body: { message: "upstream unavailable" } } });
    assert.equal(out.status, 1, `a release API failure must fail the run\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.match(out.stderr, /releases\/latest -> HTTP 503/);
    assert.equal(fileText(), null, "no data/products.json may be written when release data cannot be refreshed");
  });
});

test("a corrupted data/products.json is refused instead of being silently overwritten", () => {
  withSandbox(({ dir, run, writeProductsFile }) => {
    run(scenario(3));
    // Simulate a truncated/merged write: parseable JSON, wrong shape.
    writeProductsFile({ hello: "world" });
    const out = run(scenario(9));
    assert.equal(out.status, 1, `a wrong-shaped cache must fail the run\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.match(out.stderr, /not the \{ generatedAt, source, products \} object/);
    assert.equal(JSON.parse(readFileSync(join(dir, "data", "products.json"), "utf8")).hello, "world", "the file must be left untouched");
  });
});

test("a truncated data/products.json is refused instead of being silently overwritten", () => {
  withSandbox(({ dir, run, writeProductsFile }) => {
    run(scenario(3));
    // Truncated write (crash mid-write): not parseable JSON at all. This must
    // fail the run loudly too — the previous cache cannot be trusted and a
    // fresh write would silently discard whatever it held.
    writeProductsFile({ hello: "world" });
    const path = join(dir, "data", "products.json");
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.slice(0, Math.max(1, Math.floor(text.length / 2)))); // guaranteed truncation
    const out = run(scenario(9));
    assert.equal(out.status, 1, `a corrupt cache must fail the run\nstdout:\n${out.stdout}\nstderr:\n${out.stderr}`);
    assert.match(out.stderr, /not valid JSON/);
    assert.match(readFileSync(path, "utf8"), /"hello"/, "the corrupt file must be left untouched");
  });
});
