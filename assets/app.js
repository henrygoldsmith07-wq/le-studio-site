/* Le Studio site enhancements — deferred, dependency-free.
   1) Live product status rendered from data/products.json (refreshed by CI).
   2) Privacy-preserving analytics: OFF by default. Loads only when
      data/analytics.json opts into a cookieless Plausible domain.
      No cookies, no localStorage identifiers, no cross-site tracking,
      no personal data. Without that file nothing is loaded or sent. */
(function () {
  "use strict";

  // ---- CTA tracking: forwards to the analytics sink when it exists ----
  document.addEventListener(
    "click",
    function (e) {
      var el = e.target && e.target.closest ? e.target.closest("[data-cta]") : null;
      if (!el) return;
      var id = el.getAttribute("data-cta");
      if (typeof window.plausible === "function") {
        try { window.plausible("CTA", { props: { cta: id } }); } catch (err) {}
      }
    },
    { passive: true }
  );

  // A file:// or extension page must never inject remote analytics. The
  // protocol cannot change during a page's life, so evaluate it once here
  // instead of re-running the check (and recompiling its regex) inside the
  // opt-in handler.
  var IS_WEB = /^https?:$/.test(location.protocol);

  // ---- Live product status (progressive enhancement; silent on failure) ----
  function compact(n) {
    return n >= 1000 ? (Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, "") + "k" : String(n);
  }
  function ago(iso) {
    var days = (Date.now() - new Date(iso).getTime()) / 86400000;
    if (!isFinite(days)) return "";
    if (days < 1) return "updated today";
    if (days < 14) return "updated " + Math.max(1, Math.round(days)) + "d ago";
    if (days < 60) return "updated " + Math.round(days / 7) + "w ago";
    return "updated " + Math.round(days / 30.44) + "mo ago";
  }
  function liveLine(p) {
    if (!p || typeof p !== "object") return "";
    if (p.archived === true) return "archived";
    var bits = [];
    if (typeof p.stars === "number" && p.stars > 0) bits.push("\u2605 " + compact(p.stars));
    if (p.pushedAt) bits.push(ago(p.pushedAt));
    if (p.openIssues > 0) bits.push(p.openIssues + " open issues");
    return bits.join(" \u00b7 ");
  }
  // One bounded JSON probe shared by both enhancements: a response that
  // never arrives (stalled connection, hung proxy) must not hold a socket
  // and a pending promise until the tab closes, so every probe carries the
  // same 8s abort timeout. Abort and network failures resolve to null and
  // the callers degrade to the static markup; a response that arrives but
  // is not JSON rejects inside r.json() and lands in the same catch.
  function fetchJson(url) {
    return fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(8000) }).then(function (r) {
      return r.ok ? r.json() : null;
    });
  }

  // ---- Live product status (progressive enhancement; silent on failure) ----
  fetchJson("./data/products.json")
    .then(function (data) {
      if (!data || !data.products) return;
      var products = data.products;
      var nodes = document.querySelectorAll("[data-live-repo]");
      for (var i = 0; i < nodes.length; i++) {
        var repo = nodes[i].getAttribute("data-live-repo");
        var p = products[repo];
        if (!p) continue;
        var text = liveLine(p);
        if (text) nodes[i].textContent = text;
      }
    })
    .catch(function () {});

  // ---- Analytics opt-in: requires an explicit data/analytics.json ----
  fetchJson("./data/analytics.json")
    .then(function (cfg) {
      if (!cfg || cfg.provider !== "plausible" || !cfg.domain || cfg.cookieless !== true) return;
      if (!IS_WEB) return; // file:// etc.
      window.plausible =
        window.plausible ||
        function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
      // A document without <head> (document.write'd fragments, some embedded
      // viewers) still has a documentElement: prefer the head, fall back so
      // the injection cannot throw its way out of the enhancement.
      var head = document.head || document.documentElement;
      var s = document.createElement("script");
      s.defer = true;
      s.setAttribute("data-api", "https://plausible.io/api/event");
      s.setAttribute("data-domain", cfg.domain);
      s.src = "https://plausible.io/js/script.manual.js";
      s.addEventListener("load", function () {
        try { window.plausible("pageview"); } catch (err) {}
      });
      head.appendChild(s);
    })
    .catch(function () {});
})();
