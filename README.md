# Le Studio — family hub (marketing site)

Static landing page for the Le Studio product family:

- **Le Studio French** (`henrygoldsmith07-wq/french-practice`)
- **Chrono** calendar (`henrygoldsmith07-wq/solstice-calendar`)
- **Forq** food OS (`henrygoldsmith07-wq/food-shopping-os`)

One HTML file plus icons and screenshots — no build step. Everything below is
CI tooling only; the deployed artifact stays plain static files.

## Deploy

Vercel project, Framework Preset: **Other**, no build command, output
directory `.` (repo root). Cache headers for images/assets/data and the baseline
security headers (`nosniff`, referrer and permissions policy) live in
`vercel.json`; the local static server sends the same security headers.

## CI

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `quality.yml` | PRs + pushes to main | Metadata/canonical/sitemap validation, local link integrity, network broken-link check, Lighthouse CI against performance/a11y/best-practices/SEO budgets, Playwright visual regression, axe accessibility and site-behaviour scans |
| `freshness.yml` | Daily 06:00 UTC (+ Mondays for screenshots) | Pulls stars/activity/releases from the GitHub API into `data/products.json`; re-captures app screenshots from the live app |
| `deploy-preview.yml` | Vercel `deployment_status` events (or manual dispatch with a URL) | Validates a deployed preview: robots/sitemap reachability, full broken-link check against the URL, Lighthouse run |

### Quality budgets (`lighthouserc.json`)

Performance ≥ 0.9 · Accessibility ≥ 0.95 · Best-practices ≥ 0.9 · SEO = 1 · CLS ≤ 0.05 ·
LCP ≤ 2500 ms (warn) · script payload ≤ 15 kB (error) · image payload ≤ 300 kB (warn).
Both `lighthouserc.json` and `lighthouserc.preview.json` must stay identical; the
metadata validator fails if their budgets drift apart.

### Visual regression policy

Baselines live in `tests/visual.spec.mjs-snapshots/`. **Both pull requests and
pushes to `main` enforce comparison** — a layout change fails CI until the
baselines are refreshed deliberately: run the *Update visual baselines*
workflow (Actions tab), review the snapshots PR it opens, and merge it. That
merge is the approval step; nothing auto-commits new baselines. If the workflow's PR step fails because Actions cannot open pull requests, the run still uploads the visual-baselines-linux artifact: download it, commit the PNGs on a branch by hand, and open the PR that way - the same review-and-merge approval applies. To preview a
change locally first: `npm run test:update`.

### Broken links

External URLs matching a prefix in `.lycheeignore` are skipped with a warning.
Lines carry comments explaining why. App CTAs point at the live homepages
published in `data/products.json` (refreshed daily from the GitHub API); the
dead URLs from the 2026-08-21 migration were replaced with those verified
destinations and their exclusions removed, so CI now guards them. The only
remaining exclusions are this site's own canonical host (the registered
address) and the RTK app (repo renamed to slimout, no public homepage).
Delete a line once its target is reachable again — CI then guards it
like every other link.

## Scripts

```bash
npm run validate          # SEO/OG/JSON-LD/canonical/sitemap/robots consistency
npm run check:links       # broken-link check incl. network (--offline for local-only)
npm run fetch:data        # refresh data/products.json from the GitHub API (GITHUB_TOKEN optional)
npm run images            # regenerate WebP variants from PNGs (sharp)
npm run shots             # re-capture app screenshots via Playwright
npm test                  # visual regression, axe accessibility + site behaviour
npm run serve             # static server on :4173
# PORT=4193 npm test       # use another port when 4173 is occupied locally
```

## Live product status & CTA tracking

Cards marked `data-live-repo` render stars/activity/issue counts client-side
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

## Scripted checks

Run one command and read pass/fail before opening a PR. Recurring miss classes and the check that catches each:

| Miss class | Caught by |
| --- | --- |
| a referenced asset or picture source missing on disk | `npm run validate` |
| duplicate `id` or duplicate `data-cta` in the page | `npm run validate` |
| a product CTA missing from the JSON-LD ItemList | `npm run validate` |
| the three app screenshots are byte-identical | `npm run validate` |
| a dead external link | `npm run check:links` |
| a dark-mode or reduced-motion rule that lost the cascade, contrast below AA | `npm run test` (visual regression + axe) |
| CLS, LCP and performance budgets | Lighthouse CI |
