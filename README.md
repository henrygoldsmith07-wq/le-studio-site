# Le Studio — family hub (marketing site)

**Production: https://henrygoldsmith07-wq.github.io/le-studio-site/**
(GitHub Pages, deployed automatically on every push to `main` by
`.github/workflows/pages.yml`, with a serve + metadata smoke test.)

Static landing page for the Le Studio product family:

- **Le Studio French** (`henrygoldsmith07-wq/french-practice`)
- **Chrono** calendar (`henrygoldsmith07-wq/solstice-calendar`)
- **Forq** food OS (`henrygoldsmith07-wq/food-shopping-os`)

One HTML file plus icons and screenshots — no build step. Everything below is
CI tooling only; the deployed artifact stays plain static files.

## Deploy

GitHub Pages is the single permanent production address. The canonical URL,
Open Graph/Twitter metadata, JSON-LD ids, `sitemap.xml`, `robots.txt` and the
post-deploy smoke test all derive from it (`SITE_URL` in
`scripts/validate-meta.mjs`). Vercel may still host PR previews but is never
canonical; if you redeploy the hub there instead, change `SITE_URL` and run a
search-and-replace of the old production origin across
`index.html sitemap.xml robots.txt`.

## Product URLs come from GitHub

CTAs carry `data-home-repo`; their `href` must match the `homepage` field of
the corresponding GitHub repo (validated in CI against `data/products.json`,
self-healed client-side by `assets/app.js`). To change where a CTA points,
set the repo's homepage on GitHub — freshness picks it up; do not hand-edit
the page.

## CI

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `quality.yml` | PRs + pushes to main | Metadata/canonical/sitemap validation, local link integrity, network broken-link check, Lighthouse CI against performance/a11y/best-practices/SEO budgets, Playwright visual regression + axe accessibility scans |
| `freshness.yml` | Daily 06:00 UTC (+ Mondays for screenshots) | Pulls stars/activity/releases from the GitHub API into `data/products.json`; re-captures app screenshots from the live app |
| `deploy-preview.yml` | Vercel `deployment_status` events (or manual dispatch with a URL) | Validates a deployed preview: robots/sitemap reachability, full broken-link check against the URL, Lighthouse run |

### Quality budgets (`lighthouserc.json`)

Performance ≥ 0.9 · Accessibility ≥ 0.95 · Best-practices ≥ 0.9 · SEO = 1 · CLS ≤ 0.05.

### Visual regression policy

Baselines live in `tests/visual.spec.mjs-snapshots/`. Pull requests enforce
comparison; pushes to main regenerate baselines automatically and commit them,
so accepted content is always the new reference. After layout changes run
`npm run test:update` locally to preview diffs.

### Broken links

External URLs matching a prefix in `.lycheeignore` are skipped with a warning.
Lines carry comments explaining why (currently: Vercel deployments returning
404 after the 2026-08-21 migration, private repos). Delete a line once its
target is reachable again — CI then guards it like every other link.

## Scripts

```bash
npm run validate          # SEO/OG/JSON-LD/canonical/sitemap/robots consistency
npm run check:links       # broken-link check incl. network (--offline for local-only)
npm run fetch:data        # refresh data/products.json from the GitHub API (GITHUB_TOKEN optional)
npm run images            # regenerate WebP variants from PNGs (sharp)
npm run shots             # re-capture app screenshots via Playwright
npm test                  # visual regression + axe accessibility
npm run serve             # static server on :4173
```

## Live product status & CTA tracking

Cards marked `data-live-repo` render stars/activity/release info client-side
from `data/products.json` (refreshed daily by CI). Progressive enhancement:
if the fetch fails the page is unchanged.

CTA clicks carry `data-cta` ids. Analytics are **off by default** and only if
privacy-preserving: copy `data/analytics.example.json` to
`data/analytics.json` to enable cookieless Plausible (no cookies, no
identifiers, no personal data). The file is gitignored so tracking can never
ship by accident; delete it to disable again.

## Design

Monochrome stroke icons (no emoji in chrome). Token colours match
`@le-studio/tokens`.
