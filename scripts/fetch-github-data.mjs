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
  return res.json();
}

async function main() {
  let previous = {};
  let previousGeneratedAt = null;
  try {
    const parsed = JSON.parse(readFileSync("data/products.json", "utf8"));
    previous = parsed.products ?? {};
    previousGeneratedAt = parsed.generatedAt ?? null;
  } catch {}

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

  await Promise.all(
    REPOS.map(async (repo) => {
      try {
        const d = await gh(`/repos/${repo}`);
        // GitHub's open_issues_count includes pull requests, so it overstates
        // real issues on most repos here. Search returns the true issue count.
        // If the search call fails, leave the field out rather than publish a
        // misleading number; the page simply omits that part of the status line.
        let openIssues;
        try {
          // d.full_name follows GitHub renames (e.g. rtk -> slimout); the
          // old name in REPOS returns 422 from the search API.
          const q = encodeURIComponent(`repo:${d.full_name || repo} is:issue is:open`);
          const search = await gh(`/search/issues?q=${q}&per_page=1`);
          openIssues = search.total_count;
        } catch (e) {
          console.warn(`  issue count unavailable for ${repo}: ${e.message}`);
        }
        const entry = {
          repo,
          url: d.html_url,
          homepage: d.homepage || null,
          description: d.description ?? "",
          stars: d.stargazers_count,
          forks: d.forks_count,
          ...(Number.isInteger(openIssues) ? { openIssues } : {}),
          pushedAt: d.pushed_at,
          archived: Boolean(d.archived),
          license: d.license?.spdx_id && d.license.spdx_id !== "NOASSERTION" ? d.license.spdx_id : null,
        };
        try {
          const rel = await gh(`/repos/${repo}/releases/latest`);
          entry.latestRelease = { tag: rel.tag_name, publishedAt: rel.published_at, url: rel.html_url };
        } catch {
          // repos without releases are fine
        }
        products[repo] = entry;
        console.log(`  ok: ${repo} (stars: ${entry.stars})`);
      } catch (e) {
        if (e.status === 404) unlisted.push(repo);
        else failures.push(`${repo}: ${e.message}`);
        if (previous[repo]) {
          products[repo] = previous[repo];
          console.warn(`  kept previous data for ${repo}`);
        }
      }
    })
  );

  const ordered = Object.fromEntries(Object.entries(products).sort(([a], [b]) => a.localeCompare(b)));
  const sortedPrevious = Object.fromEntries(Object.entries(previous).sort(([a], [b]) => a.localeCompare(b)));
  const unchanged = JSON.stringify(ordered) === JSON.stringify(sortedPrevious);
  // A retained entry from a 404 is last-known data, not a fresh snapshot. If
  // nothing changed, keep the old timestamp so no commit looks freshly
  // refreshed and git-auto-commit-action has nothing to commit.
  const generatedAt = unchanged && previousGeneratedAt ? previousGeneratedAt : new Date().toISOString();
  if (unchanged) console.log("  no product data changed; keeping previous generatedAt");
  mkdirSync("data", { recursive: true });
  writeFileSync(
    "data/products.json",
    JSON.stringify({ generatedAt, source: "api.github.com", products: ordered }, null, 2) + "\n"
  );
  console.log(`fetch-github-data: wrote ${Object.keys(ordered).length} entr(ies) -> data/products.json`);

  if (unlisted.length) {
    console.log(`  not visible to this token (private or removed): ${unlisted.join(", ")}`);
  }

  if (failures.length) {
    for (const f of failures) console.error(`  fail: ${f}`);
    process.exitCode = 1;
  }
}

main();
