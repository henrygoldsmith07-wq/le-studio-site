/**
 * Offline tests for scripts/optimize-images.mjs (node:test, no browser).
 *
 * The script is a CLI, so each case runs the real file as a child process in
 * a throwaway sandbox and asserts on its exit code, stdout and stderr — the
 * same style as tests/serve.test.mjs and tests/validate-meta.test.mjs. Real
 * conversions (sharp) run against a small PNG already in the repo, so no
 * network and no external fixtures are needed.
 *
 *   node tests/optimize-images.test.mjs        (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/optimize-images.mjs", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
// icon-192.png ships as a real PNG in the repo (and must stay one, per the
// script's own header), so it doubles as a small offline conversion fixture.
const PNG_FIXTURE = join(REPO_ROOT, "icon-192.png");

function withSandbox(fn, { stageScreenshots = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "optimize-images-test-"));
  try {
    const run = (argv) => {
      const r = spawnSync(process.execPath, [SCRIPT, ...argv], {
        cwd: dir,
        encoding: "utf8",
        timeout: 60000,
      });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    };
    if (stageScreenshots) {
      mkdirSync(join(dir, "screenshots"), { recursive: true });
      copyFileSync(PNG_FIXTURE, join(dir, "screenshots", "home.png"));
    }
    fn({ dir, run });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const exists = (dir, name) => {
  try {
    statSync(join(dir, name));
    return true;
  } catch {
    return false;
  }
};

test("optimize-images: a non-PNG argument is a clean usage error, not a silent skip", () => {
  withSandbox(({ run }) => {
    for (const bad of ["README.md", "icon.svg"]) {
      const r = run([bad]);
      assert.equal(r.status, 1, `"${bad}" must exit 1 (got ${r.status})\nstderr:\n${r.stderr}`);
      assert.match(r.stderr, /not a PNG path/, `"${bad}" must print the usage error`);
      assert.doesNotMatch(r.stderr, /at file:/, `"${bad}" must not leak a stack trace`);
    }
  });
});

test("optimize-images: an unknown option is a usage error, not a silently ignored flag", () => {
  withSandbox(({ run }) => {
    const r = run(["--verbose"]);
    assert.equal(r.status, 1, `an unknown option must exit 1\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /unknown option "--verbose"/);
    assert.match(r.stderr, /node scripts\/optimize-images\.mjs \[paths\.\.\.\]/, "the error must show the usage line");
  });
});

test("optimize-images: a missing explicit input is reported and fails the run", () => {
  withSandbox(({ run }) => {
    const r = run(["screenshots/missing.png"]);
    assert.equal(r.status, 1, `a missing input must fail the run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /input not found: screenshots\/missing\.png/);
    assert.doesNotMatch(r.stdout, /nothing to do/, "a failed run must not claim \"nothing to do\"");
  });
});

test("optimize-images: a corrupt PNG fails with a one-line message and leaves no temp file", () => {
  withSandbox(({ dir, run }) => {
    writeFileSync(join(dir, "corrupt.png"), "this is not an image");
    const r = run(["corrupt.png"]);
    assert.equal(r.status, 1, `a corrupt input must fail the run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /cannot convert corrupt\.png/);
    assert.doesNotMatch(r.stderr, /at file:/, "the failure must be reported, not dumped as a raw sharp stack trace");
    assert.ok(!exists(dir, "corrupt.webp.tmp"), "the half-written temp file must be cleaned up");
    assert.ok(!exists(dir, "corrupt.webp"), "no partial output may be left behind");
  });
});

test("optimize-images: a good PNG is converted and reported", () => {
  withSandbox(({ dir, run }) => {
    copyFileSync(PNG_FIXTURE, join(dir, "shot.png"));
    const r = run(["shot.png"]);
    assert.equal(r.status, 0, `a valid PNG must convert\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /webp shot\.png: \d+\.\dkB -> \d+\.\dkB/);
    assert.ok(exists(dir, "shot.webp"), "the .webp must exist after a successful conversion");
  });
});

test("optimize-images: an up-to-date webp is skipped, and an older one is regenerated", () => {
  withSandbox(({ dir, run }) => {
    copyFileSync(PNG_FIXTURE, join(dir, "shot.png"));
    copyFileSync(PNG_FIXTURE, join(dir, "shot.webp"));
    // Bump the webp's mtime into the future: the skip branch must see it as
    // fresh regardless of filesystem timestamp granularity.
    utimesSync(join(dir, "shot.webp"), new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    let r = run(["shot.png"]);
    assert.equal(r.status, 0, `a fresh webp must not fail\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /skip shot\.png \(webp up to date\)/);
    assert.doesNotMatch(r.stdout, /webp shot\.png: \d/, "no conversion may run for a fresh webp");
    assert.match(r.stdout, /nothing to do/);

    // Now the other branch: a stale webp must be regenerated.
    utimesSync(join(dir, "shot.webp"), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    r = run(["shot.png"]);
    assert.equal(r.status, 0, `a stale webp must regenerate\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /webp shot\.png: \d+\.\dkB -> \d+\.\dkB/, "the stale webp must be converted again");
  });
});

test("optimize-images: the default run converts the pngs in screenshots/", () => {
  withSandbox(
    ({ dir, run }) => {
      const r = run([]);
      assert.equal(r.status, 0, `the default run must succeed\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stdout, /webp screenshots\/home\.png/);
      assert.ok(exists(join(dir, "screenshots"), "home.webp"), "the default run must write screenshots/home.webp");
    },
    { stageScreenshots: true }
  );
});

test("optimize-images: a missing default screenshots/ directory fails instead of a silent no-op", () => {
  withSandbox(({ run }) => {
    const r = run([]);
    assert.equal(r.status, 1, `a missing default directory must fail\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /cannot read the default screenshots\/ directory/);
    assert.doesNotMatch(r.stderr, /at file:/, "no stack trace may be dumped for a missing default directory");
  });
});
