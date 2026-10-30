#!/usr/bin/env node
/**
 * Pulls product facts from the GitHub API into data/products.json, which
 * assets/app.js renders as live status lines on the page. Scheduled by
 * .github/workflows/freshness.yml so project content stays fresh with no
 * build step and no manual edits.
 *
 * Env: GITHUB_TOKEN (optional; raises rate limit from 60 to 5000 req/h).
 *
 *   node scripts/fetch-github-data.mjs
 */
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";

const REPOS = [
  "henrygoldsmith07-wq/french-practice",
  "henrygoldsmith07-wq/solstice-calendar",
  "henrygoldsmith07-wq/food-shopping-os",
  "henrygoldsmith07-wq/revise",
  "henrygoldsmith07-wq/arise",
  "henrygoldsmith07-wq/emotion-tracker",
  "henrygoldsmith07-wq/daily-debate",
  "henrygoldsmith07-wq/rtk",
];

const TOKEN = process.env.GITHUB_TOKEN ?? "";
const HEADERS = {
  accept: "application/vnd.github+json",
  "user-agent": "le-studio-site-freshness-bot",
  ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
};

async function gh(pathname, attempt = 1) {
  const res = await fetch(`https://api.github.com${pathname}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0" && attempt <= 2) {
    const resetMs = Number(res.headers.get("x-ratelimit-reset") ?? 0) * 1000;
    const wait = Math.min(Math.max(resetMs - Date.now(), 2000), 65000);
    console.warn(`  rate limited; waiting ${Math.round(wait / 1000)}s`);
    await new Promise((r) => setTimeout(r, wait));
    return gh(pathname, attempt + 1);
  }
  if (!res.ok) {
    const err = new Error(`${pathname} -> HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  // A 200 does not guarantee repository data: a captive portal or broken
  // proxy can answer with a non-JSON body (res.json() rejects above) or with
  // JSON of the wrong shape. Feeding such a payload into products.json would
  // publish bogus live status, so it fails like any other bad response.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    const err = new Error(
      `${pathname} -> unexpected payload: expected a JSON object, got ${
        body === null ? "null" : Array.isArray(body) ? "array" : typeof body
      }`
    );
    err.status = res.status;
    throw err;
  }
  return body;
}

async function main() {
  let previousFile = null;
  try {
    previousFile = JSON.parse(readFileSync("data/products.json", "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") {
      // A file that exists but does not parse cannot serve as the previous
      // run's cache: continuing would treat it as empty and then overwrite
      // it, destroying whatever it held. Say so and stop; deleting the file
      // is the explicit way to start over.
      console.error(`fetch-github-data: data/products.json is not valid JSON (${e.message}) — refusing to overwrite it; delete it or fix it first`);
      process.exit(1);
    }
    // ENOENT: no previous data (first run) — nothing to cache.
  }
  if (previousFile !== null) {
    const shapeOk =
      previousFile &&
      typeof previousFile === "object" &&
      !Array.isArray(previousFile) &&
      typeof previousFile.generatedAt === "string" &&
      typeof previousFile.source === "string" &&
      previousFile.products &&
      typeof previousFile.products === "object" &&
      !Array.isArray(previousFile.products);
    if (!shapeOk) {
      console.error("fetch-github-data: data/products.json is not the { generatedAt, source, products } object this script writes — refusing to trust it as the previous cache; delete it or fix it first");
      process.exit(1);
    }
  }
  const previous = previousFile?.products ?? {};

  const products = {};
  const failures = [];
  // A 404 means this token cannot see the repo -- every private project in
  // REPOS answers that way, because a workflow's GITHUB_TOKEN is scoped to the
  // repository it runs in and cannot read other private repos. That is the
  // steady state here, not a transient error, and a site showing *public*
  // product status has nothing to display for a private repo anyway. Treat it
  // as "not publicly listable" and keep going; genuine failures (5xx, rate
  // limiting, network) still fail the job so real breakage stays visible.
  const unlisted = [];
  // Repos that failed AND have no previous data (see the guard below).
  const uncacheable = [];

  await Promise.all(
    REPOS.map(async (repo) => {
      try {
        const d = await gh(`/repos/${repo}`);
        const entry = {
          repo,
          url: d.html_url,
          homepage: d.homepage || null,
          description: d.description ?? "",
          stars: d.stargazers_count,
          forks: d.forks_count,
          openIssues: d.open_issues_count,
          pushedAt: d.pushed_at,
          archived: Boolean(d.archived),
          license: d.license?.spdx_id && d.license.spdx_id !== "NOASSERTION" ? d.license.spdx_id : null,
        };
        try {
          const rel = await gh(`/repos/${repo}/releases/latest`);
          entry.latestRelease = { tag: rel.tag_name, publishedAt: rel.published_at, url: rel.html_url };
        } catch (e) {
          // A missing release is expected, but auth/rate-limit/network/server
          // failures must remain visible instead of being mistaken for a repo
          // with no releases.
          if (e.status !== 404) throw e;
        }
        products[repo] = entry;
        console.log(`  ok: ${repo} (stars: ${entry.stars})`);
      } catch (e) {
        if (e.status === 404) unlisted.push(repo);
        else {
          failures.push(`${repo}: ${e.message}`);
          // A failure with no previous data to fall back on means the rewrite
          // below would silently drop this repository's live status from the
          // page, so the result must not be published at all.
          if (!previous[repo]) uncacheable.push(repo);
        }
        if (previous[repo]) {
          products[repo] = previous[repo];
          console.warn(`  kept previous data for ${repo}`);
        }
      }
    })
  );

  const ordered = Object.fromEntries(Object.entries(products).sort(([a], [b]) => a.localeCompare(b)));

  // Report every failure before deciding what to publish, so the log always
  // names the repos that could not be refreshed, whatever the outcome.
  if (failures.length) {
    for (const f of failures) console.error(`  fail: ${f}`);
    // A failure with no previous data to fall back on cannot appear in the
    // result, so the rewrite below would silently drop that repository's live
    // status from the page (or publish an empty products.json when every repo
    // failed). Publishing such a result is worse than publishing nothing: the
    // workflow would commit it and the page would show "unknown" status for a
    // repo it previously described. Fail without writing anything.
    if (uncacheable.length) {
      for (const repo of uncacheable) console.error(`  refuse: ${repo} has no previous data to fall back on; not writing a result that would omit it`);
      process.exitCode = 1;
      return;
    }
    process.exitCode = 1;
  }

  // Rewrite data/products.json only when the product payload actually
  // changed. generatedAt alone is not a change: rewriting it on every run
  // makes the freshness workflow commit a timestamp-only diff on quiet days
  // (see history: identical except generatedAt), each triggering Vercel
  // builds and review noise for zero content.
  const payload = JSON.stringify(ordered, null, 2) + "\n";
  const unchanged =
    previousFile !== null &&
    previousFile.source === "api.github.com" &&
    JSON.stringify(previous, null, 2) + "\n" === payload;
  if (unchanged) {
    console.log(`fetch-github-data: no changes since ${previousFile.generatedAt} — data/products.json left untouched`);
  } else {
    mkdirSync("data", { recursive: true });
    writeFileSync(
      "data/products.json",
      JSON.stringify({ generatedAt: new Date().toISOString(), source: "api.github.com", products: ordered }, null, 2) + "\n"
    );
    console.log(`fetch-github-data: wrote ${Object.keys(ordered).length} entr(ies) -> data/products.json`);
  }

  if (unlisted.length) {
    console.log(`  not visible to this token (private or removed): ${unlisted.join(", ")}`);
  }
}

main();
