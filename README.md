# Le Studio — family hub (marketing site)

Static landing page for the Le Studio product family:

- **Le Studio French** (`henrygoldsmith07-wq/french-practice`)
- **Chrono** calendar (`henrygoldsmith07-wq/solstice-calendar`)
- **Forq** food OS (`henrygoldsmith07-wq/food-shopping-os`)

One HTML file plus icons and screenshots — no build step. Everything below is
CI tooling only; the deployed artifact stays plain static files.

## Deploy

Vercel project, Framework Preset: **Other**, no build command, output
directory `.` (repo root). Cache headers for images/assets/data live in
`vercel.json`.

## CI

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `quality.yml` | PRs + pushes to main | Metadata/canonical/sitemap validation, local link integrity, network broken-link check, Lighthouse CI against performance/a11y/best-practices/SEO budgets, Playwright visual regression + axe accessibility scans |
| `freshness.yml` | Daily 06:00 UTC (+ Mondays for screenshots) | Pulls stars/activity/releases from the GitHub API into `data/products.json`; re-captures app screenshots from the live app |
| `deploy-preview.yml` | Vercel `deployment_status` events (or manual dispatch with a URL) | Validates a deployed preview: robots/sitemap reachability, full broken-link check against the URL, Lighthouse run |
| `production.yml` | Every 6 hours (+ manual dispatch) | Checks canonical `/`, robots, sitemap and every guarded outbound destination |

### Quality budgets (`lighthouserc.json`)

Performance ≥ 0.9 · Accessibility ≥ 0.95 · Best-practices ≥ 0.9 · SEO = 1 · CLS ≤ 0.05.

### Visual regression policy

Baselines live in `tests/visual.spec.mjs-snapshots/`. **Both pull requests and
pushes to `main` enforce comparison** — a layout change fails CI until the
baselines are refreshed deliberately: run the *Update visual baselines*
workflow (Actions tab), review the snapshots PR it opens, and merge it. That
merge is the approval step; nothing auto-commits new baselines. To preview a
change locally first: `npm run test:update`.

### Broken links

External URLs matching a prefix in `.lycheeignore` are skipped with a warning.
The canonical host is the only current exception, and only while its Vercel
deployment is being restored. Product CTAs must match the `homepage` in
`data/products.json`; `npm run validate` fails when they drift. Product cards
are published only when they have a publicly reachable destination.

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
