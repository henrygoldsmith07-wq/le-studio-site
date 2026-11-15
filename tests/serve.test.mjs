/**
 * Offline tests for scripts/serve.mjs (node:test, no browser).
 *
 * Boots the real server on an ephemeral port and exercises the request
 * paths that hardening depends on. No network beyond 127.0.0.1.
 *
 *   node tests/serve.test.mjs        (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../scripts/serve.mjs", import.meta.url));

test("serve: a non-numeric or out-of-range port is a clean usage error, not a stack trace", () => {
  // Number("abc") is NaN and Number("70000") is out of range: both used to
  // reach server.listen() and die with Node's raw
  // "RangeError [ERR_SOCKET_BAD_PORT]" stack trace.
  for (const bad of ["abc", "70000", "-1", ""]) {
    const r = spawnSync(process.execPath, [SERVER, bad], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(r.status, 1, `"${bad}" must exit 1 (got ${r.status})\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /serve: invalid port/, `"${bad}" must print the usage error`);
    assert.doesNotMatch(r.stderr, /RangeError|ERR_SOCKET_BAD_PORT/, `"${bad}" must not leak a raw stack trace`);
    assert.doesNotMatch(r.stderr, /at file:/, `"${bad}" must not leak internal frames`);
  }
});

async function startServer() {
  const child = spawn(process.execPath, [SERVER, "0"], { stdio: ["ignore", "pipe", "inherit"] });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not announce its port")), 8000);
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d;
      const m = buf.match(/serve: http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    });
    child.on("exit", (code) => reject(new Error(`server exited early (${code})`)));
  });
  return { child, base };
}

async function get(base, path) {
  const res = await fetch(base + path, { redirect: "manual" });
  return { status: res.status, type: res.headers.get("content-type") };
}

test("serve: malformed percent-encoding in the path answers 403, never a 500 crash", async () => {
  const { child, base } = await startServer();
  try {
    // decodeURIComponent("%") and "%zz" throw URIError; the handler must map
    // that to a client error, not an unhandled exception / HTTP 500.
    // (Bad escapes in the *query* are legal per RFC 3986 and stay 200.)
    for (const bad of ["/%", "/%zz", "/%e0%80", "/screenshots%"]) {
      const { status } = await get(base, bad);
      assert.notEqual(status, 500, `${bad} must not crash the handler`);
      assert.equal(status, 403, `${bad} should be rejected pre-decode`);
    }
  } finally {
    child.kill();
  }
});

test("serve: percent-encoded path separators cannot smuggle file reads", async () => {
  const { child, base } = await startServer();
  try {
    // %2f is a separator, not part of a filename: after decoding it would
    // traverse into data/ and tests/ invisibly to any pre-decode policy.
    for (const smuggle of ["/data%2fproducts.json", "/tests%2fapp.spec.mjs"]) {
      const { status } = await get(base, smuggle);
      assert.equal(status, 403, `${smuggle} must be rejected pre-decode`);
    }
  } finally {
    child.kill();
  }
});

test("serve: dot-segment traversal is refused on the raw socket, whatever the encoding", async () => {
  const { child, base } = await startServer();
  try {
    const { hostname, port } = new URL(base);
    for (const evil of [
      "/../package.json", // would read a file above ROOT if served
      "/%2e%2e/%2e%2e/.gitignore",
      "/..%2fpackage.json",
      "/..%5cpackage.json",
      "/%2e%2e%2f%2e%2e%2fpackage.json",
    ]) {
      const status = await new Promise((resolve, reject) => {
        const sock = net.connect(Number(port), hostname, () => {
          sock.write(`GET ${evil} HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`);
        });
        sock.setEncoding("utf8");
        let head = "";
        sock.on("data", (d) => {
          head += d;
          const m = head.match(/\r\n\r\n/);
          if (m) {
            resolve(Number(head.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1] ?? 0));
            sock.destroy();
          }
        });
        sock.on("error", reject);
      });
      assert.ok(status === 400 || status === 403 || status === 404, `${evil} must not be served (got ${status})`);
      assert.notEqual(status, 200, `${evil} must not be served`);
    }
  } finally {
    child.kill();
  }
});

test("serve: normal traffic is untouched by the hardening", async () => {
  const { child, base } = await startServer();
  try {
    const root = await get(base, "/");
    assert.equal(root.status, 200);
    assert.match(root.type, /^text\/html/);

    const json = await get(base, "/data/products.json");
    assert.equal(json.status, 200);
    assert.match(json.type, /^application\/json/);

    const js = await get(base, "/assets/app.js");
    assert.equal(js.status, 200);
    assert.match(js.type, /^text\/javascript/);

    const missing = await get(base, "/definitely-not-here");
    assert.equal(missing.status, 404);

    // Query strings keep bad escapes (RFC 3986) and must not fail the request.
    const q = await get(base, "/?q=%e0%80");
    assert.equal(q.status, 200);
  } finally {
    child.kill();
  }
});
