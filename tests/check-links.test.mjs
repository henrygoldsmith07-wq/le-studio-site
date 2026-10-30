/**
 * Offline tests for scripts/check-links.mjs (node:test, no browser).
 *
 * The checker resolves every href/src against its working directory, so
 * these tests build a throwaway mini-site in a temp dir and run the real
 * script inside it with --offline. No network access is needed or performed
 * (offline mode skips remote URLs by design, which is asserted too).
 *
 *   node tests/check-links.test.mjs    (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/check-links.mjs", import.meta.url));

const PAGE = (body) => `<!doctype html><html><body>${body}</body></html>`;

/** Builds a temp mini-site, runs the checker inside it, cleans up. */
function withSandbox(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "check-links-test-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      const p = join(dir, name);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, content);
    }
    const run = (...args) =>
      spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", timeout: 20000 });
    fn({ run, dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a page whose links and anchors all resolve passes with exit 0", () => {
  withSandbox(
    {
      "index.html": PAGE(`<p id="top">start</p><a href="#top">up</a><a href="./other.html#real">a</a><img src="./pic.png" alt="">`),
      "other.html": PAGE(`<p id="real">x</p>`),
      "pic.png": "png",
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 0, `expected exit 0\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stdout, /OK — all targets resolve/);
      assert.equal(r.stderr, "", "a passing run must stay silent on stderr");
    }
  );
});

test("a local link to a missing file fails and names the target", () => {
  withSandbox({ "index.html": PAGE(`<a href="./missing.html">x</a>`) }, ({ run }) => {
    const r = run("--offline");
    assert.equal(r.status, 1, `a missing target must fail the run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /local link target missing: \.\/missing\.html/);
  });
});

test("an in-page anchor that does not exist fails", () => {
  withSandbox({ "index.html": PAGE(`<a href="#nope">x</a>`) }, ({ run }) => {
    const r = run("--offline");
    assert.equal(r.status, 1, `a dangling anchor must fail the run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /in-page anchor #nope not found/);
  });
});

test("an anchor into another local page is verified against that page's ids", () => {
  withSandbox(
    {
      "index.html": PAGE(`<a href="./other.html#ghost">x</a>`),
      "other.html": PAGE(`<p>no such id here</p>`),
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 1, `a cross-page dangling anchor must fail\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stderr, /anchor #ghost not found in \.\/other\.html/);
    }
  );
});

test("a query string on a local link must not break file resolution", () => {
  withSandbox(
    {
      "index.html": PAGE(`<a href="./other.html?utm=x#real">x</a>`),
      "other.html": PAGE(`<p id="real">x</p>`),
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 0, `campaign params must not fake a broken link\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    }
  );
});

test("non-link schemes are ignored while srcset entries are each resolved", () => {
  withSandbox(
    {
      "index.html": PAGE(
        `<a href="mailto:a@b.c">m</a><a href="tel:+123">t</a><a href="javascript:void(0)">j</a>` +
          `<a href="#">#</a><img srcset="./ok.png 1x, ./gone.png 2x" alt="">`
      ),
      "ok.png": "png",
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 1, `the missing srcset entry must fail the run\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stderr, /local link target missing: \.\/gone\.png/);
      assert.doesNotMatch(r.stderr, /mailto|tel:|javascript:/, "schemes without a file target must not be reported");
    }
  );
});

test("offline mode skips remote URLs instead of touching the network", () => {
  withSandbox(
    {
      // RFC 2606 .invalid TLD: nothing anywhere could resolve this, so any
      // network attempt would surface as a failure rather than exit 0.
      "index.html": PAGE(`<a href="https://host.invalid/never">r</a>`),
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 0, `offline mode must not check remotes\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stdout, /offline mode — network checks skipped/);
    }
  );
});

test("a malformed JSON-LD block is ignored, not a crash", () => {
  withSandbox(
    {
      "index.html": PAGE(`<script type="application/ld+json">{definitely not json</script><a href="./other.html">a</a>`),
      "other.html": PAGE(`<p>x</p>`),
    },
    ({ run }) => {
      const r = run("--offline");
      assert.equal(r.status, 0, `bad inline JSON must not crash the checker\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    }
  );
});

test("--file / --url without a value are usage errors, not undefined fetches", () => {
  withSandbox({ "index.html": PAGE("x") }, ({ run }) => {
    for (const [flag, re] of [
      ["--file", /--file needs a path/],
      ["--url", /--url needs a base URL/],
    ]) {
      const r = run(flag);
      assert.equal(r.status, 1, `"${flag}" with no value must exit 1\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stderr, re, `"${flag}" with no value must print the usage error`);
      assert.doesNotMatch(r.stderr, /TypeError|ERR_INVALID_URL/, `"${flag}" must not leak a raw error`);
    }
  });
});

test("--url and --file together are rejected instead of one mode silently winning", () => {
  withSandbox(
    {
      "index.html": PAGE("x"),
      "other.html": PAGE("y"),
    },
    ({ run }) => {
      const r = run("--url", "https://example.com", "--file", "other.html");
      assert.equal(r.status, 1, `the modes must not combine\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      assert.match(r.stderr, /--url and --file are mutually exclusive/);
      assert.doesNotMatch(r.stderr, /TypeError/, "must not leak a raw error");
    }
  );
});
