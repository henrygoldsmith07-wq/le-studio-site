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
  let previousFile = null;
  try {
    previousFile = JSON.parse(readFileSync("data/products.json", "utf8"));
  } catch {}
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

  if (failures.length) {
    for (const f of failures) console.error(`  fail: ${f}`);
    process.exitCode = 1;
  }
}

main();
