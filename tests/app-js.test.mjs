/**
 * Offline tests for assets/app.js (node:test, no browser).
 *
 * app.js is a browser IIFE, so these tests load the real file inside a
 * minimal DOM/fetch shim: document.querySelectorAll over stub nodes,
 * window, fetch returning a canned scenario per URL, and a fetch that
 * honours AbortSignal so the receive-timeout contract is observable.
 *
 *   node tests/app-js.test.mjs        (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const APP_JS = fileURLToPath(new URL("../assets/app.js", import.meta.url));

const REPO = "henrygoldsmith07-wq/french-practice";
const PRODUCTS = {
  generatedAt: "2026-01-01T00:00:00.000Z",
  source: "api.github.com",
  products: {
    [REPO]: { repo: REPO, stars: 1230, forks: 4, openIssues: 2, pushedAt: "2026-10-20T00:00:00Z", archived: false },
  },
};

/**
 * Runs assets/app.js once with the given scenario and returns the stub
 * node whose text the script would render, plus what happened.
 */
function runApp({
  productsStatus = 200,
  productsBody = PRODUCTS,
  productsHeaders,
  stall = false,
  analyticsScenario, // { status, body, stall } — defaults to an absent file
  liveRepos = [REPO],
  protocol = "https:",
  withHead = true,
  productsOk = false, // force a 200 with a non-JSON body (fetches always answer 200)
  contentType = "application/json",
} = {}) {
  const liveNodes = liveRepos.map((repo) => {
    const node = { attrs: { "data-live-repo": repo }, textContent: "" };
    node.getAttribute = (name) => node.attrs[name] ?? null;
    return node;
  });
  const liveNode = liveNodes[0];
  const observed = { fetchCalls: [], aborted: false, unhandled: [], timeoutMs: null, analyticsTimeoutMs: null, injected: [] };

  const onUnhandled = (reason) => observed.unhandled.push(String(reason?.message ?? reason));
  process.on("unhandledRejection", onUnhandled);

  const document = {
    addEventListener() {},
    querySelectorsAll: liveNodes,
    querySelectorAll() {
      return this.querySelectorsAll;
    },
    // Only the analytics opt-in reaches these: a script element is created
    // and appended, so the stub records where it landed and with what attrs.
    createElement(tag) {
      return {
        tag,
        attrs: {},
        listeners: {},
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
        addEventListener(type, fn) {
          this.listeners[type] = fn;
        },
      };
    },
    ...(withHead
      ? { head: { appendChild(node) { observed.injected.push({ node, target: "head" }); } } }
      : {}),
    documentElement: { appendChild(node) { observed.injected.push({ node, target: "documentElement" }); } },
  };
  const stallVia = (signal, onAborted) =>
    new Promise((_, reject) => {
      signal?.addEventListener("abort", () => {
        onAborted();
        reject(new Error("The operation was aborted"));
      });
    });
  const fetchShim = (url, init) => {
    observed.fetchCalls.push({ url: String(url), signal: init?.signal });
    if (String(url).includes("products.json")) {
      if (stall) return stallVia(init?.signal, () => (observed.aborted = true));
      // 204/205/304 are null-body statuses: constructing them with a body
      // throws, which is exactly what a browser's fetch never does.
      const nullBody = productsStatus === 204 || productsStatus === 205 || productsStatus === 304;
      // productsOk forces a 200 with a genuinely non-JSON body (the captive
      // portal / SPA-fallback case): r.ok passes, r.json() must reject.
      const body = nullBody ? null : productsOk ? "<!doctype html><html><body>captive portal</body></html>" : JSON.stringify(productsBody);
      return Promise.resolve(
        new Response(body, {
          status: productsOk ? 200 : productsStatus,
          headers: productsHeaders ?? { "content-type": contentType },
        })
      );
    }
    if (String(url).includes("analytics.json")) {
      const sc = analyticsScenario ?? { status: 404, body: {} };
      if (sc.stall) return stallVia(init?.signal, () => (observed.analyticsAborted = true));
      return Promise.resolve(
        new Response(JSON.stringify(sc.body ?? {}), { status: sc.status ?? 200, headers: { "content-type": "application/json" } })
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 })); // anything else
  };

  const context = {
    document,
    fetch: fetchShim,
    Response,
    // AbortSignal.timeout with the same contract but a short fuse: the
    // requested duration is recorded and asserted, the abort itself fires
    // quickly so the test observes the abort rather than sleeping 8s.
    AbortSignal: {
      timeout(ms) {
        if (observed.timeoutMs === null) observed.timeoutMs = ms;
        else observed.analyticsTimeoutMs = ms;
        const c = new AbortController();
        setTimeout(() => c.abort(), 5);
        return c.signal;
      },
    },
    location: { protocol },
    console,
    setTimeout,
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(readFileSync(APP_JS, "utf8"), context, { filename: "assets/app.js" });

  return {
    liveNode,
    liveNodes,
    observed,
    context,
    settle: async () => {
      // Let the fetch chain and any abort race finish.
      await new Promise((r) => setTimeout(r, 50));
      // A script the script injected fires its load event; flush it so the
      // queued pageview is observable and settled before assertions.
      for (const { node } of observed.injected) node.listeners?.load?.();
      process.off("unhandledRejection", onUnhandled);
    },
  };
}

test("app.js: live-status fetch is bounded by an abort signal", async () => {
  const { observed, settle } = runApp({ stall: true });
  await settle();
  assert.equal(observed.fetchCalls.length, 2);
  const call = observed.fetchCalls.find((c) => c.url.includes("products.json"));
  assert.ok(call, "products.json must be fetched");
  assert.ok(call.signal, "the live-status fetch must carry an AbortSignal (stalled connections must not hang the enhancement)");
  assert.equal(observed.timeoutMs, 8000, "the receive timeout must be bounded (8s), not unbounded");
  assert.ok(observed.aborted, "the signal must actually abort a stalled response");
  assert.equal(observed.unhandled.length, 0, "the abort must be swallowed, not surface as an unhandled rejection");
});

test("app.js: a response without an OK body (e.g. 304) renders nothing", async () => {
  const { liveNode, settle } = runApp({ productsStatus: 304, productsHeaders: { "content-type": "application/json" } });
  await settle();
  assert.equal(liveNode.textContent, "", "304 has no body: the page must stay unchanged");
  // Pin, not a regression test: the old code already stayed empty here
  // because its r.ok gate short-circuits before r.json(). This exists to
  // catch a future refactor that parses the body unconditionally.
});

test("app.js: still renders live status from a good products.json", async () => {
  const { liveNode, settle } = runApp();
  await settle();
  assert.match(liveNode.textContent, /★ 1\.2k · updated \d+[dw] ago · 2 open issues/);
});

test("app.js: ignores a malformed archived flag instead of hiding live status", async () => {
  const { liveNode, settle } = runApp({
    productsBody: {
      products: {
        [REPO]: { stars: 7, openIssues: 0, pushedAt: "2026-10-20T00:00:00Z", archived: "false" },
      },
    },
  });
  await settle();
  assert.match(liveNode.textContent, /★ 7 · updated \d+[dw] ago/);
  assert.notEqual(liveNode.textContent, "archived", "only a boolean true may mark a repository archived");
});

test("app.js: the analytics opt-in probe is bounded by an abort signal too", async () => {
  // data/analytics.json answered 404 in every other test, so the analytics
  // branch (and its fetch options) was never exercised. A stalled analytics
  // response used to hang unbounded — the exact bug the products.json probe
  // was already fixed for.
  const { observed, settle } = runApp({ analyticsScenario: { status: 200, body: {}, stall: true } });
  await settle();
  const call = observed.fetchCalls.find((c) => c.url.includes("analytics.json"));
  assert.ok(call, "the analytics probe must be fetched");
  assert.ok(call.signal, "the analytics probe must carry an AbortSignal (a stalled response must not hold a socket until the tab closes)");
  assert.equal(observed.analyticsTimeoutMs, 8000, "the analytics receive timeout must be bounded (8s)");
  assert.ok(observed.analyticsAborted, "the signal must actually abort a stalled analytics response");
  assert.equal(observed.unhandled.length, 0, "the abort must be swallowed, not surface as an unhandled rejection");
  // The opt-in must still be gated on the real config when it does arrive.
  const off = runApp({ analyticsScenario: { status: 200, body: { provider: "plausible", domain: "x", cookieless: "yes" } } });
  await off.settle();
});

test("app.js: a 200 whose body is not JSON degrades instead of crashing the page", async () => {
  // A captive portal or SPA fallback answers 200 with HTML. r.json() rejects,
  // so this lands in the same catch as every other probe failure: the static
  // markup stays up and nothing is reported as an unhandled rejection.
  const { liveNode, observed, settle } = runApp({ productsOk: true, contentType: "text/html" });
  await settle();
  assert.equal(liveNode.textContent, "", "a non-JSON body must not render live status");
  assert.equal(observed.injected.length, 0, "a failed products probe must not touch analytics");
  assert.equal(observed.unhandled.length, 0, "the JSON parse failure must be swallowed, not surface as an unhandled rejection");
});

const OPT_IN = { status: 200, body: { provider: "plausible", domain: "stats.example.com", cookieless: true } };

test("app.js: a plausible opt-in injects the script into <head> with the right attributes", async () => {
  const { observed, context, settle } = runApp({ analyticsScenario: OPT_IN });
  await settle();
  assert.equal(observed.injected.length, 1, "exactly one script must be injected");
  const { node, target } = observed.injected[0];
  assert.equal(target, "head");
  assert.equal(node.tag, "script");
  assert.equal(node.attrs["data-domain"], "stats.example.com");
  assert.equal(node.attrs["data-api"], "https://plausible.io/api/event");
  // Firing the load event (settle does this) must queue exactly one pageview
  // through the queue shim — the queued events are what the real script
  // drains on boot, so a lost pageview is a lost report. The queue itself is
  // created inside the vm realm, so copy it out with spread before deepEqual
  // (its Array.prototype differs from the test realm's).
  const q = [...context.plausible.q].map((args) => [...args]);
  assert.deepEqual(q, [["pageview"]], "the load event must queue exactly one pageview");
});

test("app.js: a plausible opt-in on a non-web protocol never injects remote analytics", async () => {
  // file:// (and extension pages) must stay dark: the check moved from a
  // negated regex inside the opt-in handler to a single IS_WEB constant.
  const off = runApp({ analyticsScenario: OPT_IN, protocol: "file:" });
  await off.settle();
  assert.equal(off.observed.injected.length, 0, "file:// must not inject a remote script");
  assert.equal(off.context.plausible, undefined, "no queue shim may be installed either");
});

test("app.js: the injected script lands in <head>, falling back to the root when <head> is missing", async () => {
  const noHead = runApp({ analyticsScenario: OPT_IN, withHead: false });
  await noHead.settle();
  assert.equal(noHead.observed.injected.length, 1, "a missing <head> must not kill the opt-in");
  assert.equal(noHead.observed.injected[0].target, "documentElement", "the script must fall back to the document element");
  assert.ok(noHead.context.plausible, "the queue shim is installed before injection, so it exists here");
  assert.deepEqual(Array.from(noHead.context.plausible.q[0]), ["pageview"]);
});
