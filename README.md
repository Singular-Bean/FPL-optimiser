# FPL Data Explorer

A web application for exploring and analysing Fantasy Premier League (FPL) data
from the public, unauthenticated FPL API. Runs locally for now; structured so it
can be deployed to Vercel later without frontend changes.

## Requirements

- Node.js (current LTS or later)
- npm

## Getting started

```bash
npm install
npm run dev
```

Open http://localhost:5173. The dev server proxies `/api/fpl/*` to
`https://fantasy.premierleague.com/api/*`, so browser code only ever uses
same-origin relative URLs (the FPL API does not send CORS headers).

## Commands

```bash
npm run dev       # local development server
npm run build     # production build to dist/
npm run preview   # serve the production build; the API proxy is dev-only
npm run lint      # ESLint
npm test          # Vitest, single run
```

## Project overview

Single-page React app (Vite + React 19, JavaScript ES modules):

- `src/api/fpl.js` — same-origin FPL API client (plain `fetch`)
- `src/hooks/` — TanStack Query hooks for FPL endpoints
- `src/lib/fpl.js` — pure data transformations (price units, joins, gameweek
  selection), unit tested in `src/lib/fpl.test.js`
- `src/components/ui/` — shadcn/ui generated components (do not hand-edit)
- `src/App.jsx` — current page: gameweek card, manager squad view and the
  squad optimiser

Data fetching is cached by TanStack Query with a five-minute stale time for
bootstrap data; no polling, one retry on failure.

## Squad optimiser

Enter a manager ID (public data; there is no FPL login in this app) to load a
squad, estimated selling prices and bank, then run either optimiser feature:

1. **Best £100m team** — the most-owned 15-man squad purchasable for £100.0m.
2. **Optimise my transfers** — the most-owned squad reachable from the current
   squad within a chosen number of transfers, using the manager's total funds
   (estimated selling prices plus bank). The result also compares making the
   move now against rolling the free transfer: with one more transfer next
   week, would a bigger move become possible? The two-week comparison and its
   assumptions are shown in the verdict card (`src/lib/transferDecision.js`).

"Most-owned" maximises `selected_by_percent` weighted by how often each bench
position actually plays (starter 100%, sub 1 ≈ 69.6%, sub 2 ≈ 31.1%,
sub 3 ≈ 9.3%, sub GK ≈ 4.6%, from a historical analysis). Among equal-scoring
squads the optimiser prefers the fewest transfers, then the lowest squad cost.
The optimisation runs in the browser (mixed-integer programming via
`javascript-lp-solver`); the formulation and solver constraints are documented
in `docs/team-optimiser-plan.md`.

Caveats worth knowing:

- Selling prices are **estimates** derived from the public transfer ledger
  (`element_in_cost`) and the FPL sell-on rule:
  `sell = min(buy + floor(max(now − buy, 0) × 0.5), now)` — falls cancel
  rises one-for-one before the fee applies. The rule reproduces all 15
  selling prices of a real squad (verified against the FPL pitch view,
  2026-12-01) and 14 of 15 recorded transfer payouts in the test fixtures;
  the app still labels the values as estimates because the public API never
  exposes the authoritative figures.
- The Free Hit chip is assumed never to be used; a free-hit gameweek's picks
  would not represent the owned squad.
- The number of transfers available is not public data and is user input.

## Deployment (Vercel)

Import the repository into Vercel (framework preset **Vite** is auto-detected)
and deploy — no extra configuration is needed. The production proxy is the
serverless function `api/proxy.js`, routed by `vercel.json`, which rewrites
`/api/fpl/:path*` to the function (passing the endpoint as `?path=…`) and sets
`"trailingSlash": false` so slashed URLs 308-redirect to canonical slash-less
ones. The function:

- fetches from `https://fantasy.premierleague.com/api/*` server-side (the
  browser only ever uses same-origin relative URLs);
- forces exactly one trailing slash (the upstream API 301-redirects slash-less
  paths, which would otherwise end in a cross-origin failure);
- only proxies plain GET endpoint segments; passes upstream status codes
  through (404 for an unknown manager, etc.);
- sets `Cache-Control: public, s-maxage=300, stale-while-revalidate=600` so
  repeat requests within five minutes are served from Vercel's edge cache.

After deploying, diagnose in this order (use slash-less URLs — slashed ones
are 308-redirected to these):

1. `https://<your-app>.vercel.app/api/fpl/health` — must return
   `{"ok":true,...}`. This proves routing and the function itself work
   without calling the FPL API.
   - **404 here** means the function or rewrite is not in the deployment:
     check that Vercel builds the same repo/branch you pushed to (dashboard →
     Settings → Git) and that the latest deployment contains `api/proxy.js`
     and `vercel.json`.
2. `https://<your-app>.vercel.app/api/fpl/bootstrap-static` — should return
   the season JSON. A 403/502 here means the FPL API (Cloudflare) rejected
   Vercel's request; the function's log lines will show it.
3. The invocation logs live in the Vercel dashboard: project → **Logs** tab
   (filter to Production), or `vercel logs <deployment-url>` from the CLI.
   Each request emits `request` / `done` / `upstream-error` JSON lines.

Note: Vercel's edge cache keeps proxied 404 responses for up to five minutes
(`s-maxage`), so a fixed deployment can briefly keep serving a 404 that was
cached while the proxy was broken — append `?cb=<anything>` to bypass it when
re-testing.

(Vercel's dev proxy is `npm run dev` locally; `npm run preview` will not
proxy the API.)

If FPL ever rejects requests from Vercel's infrastructure (its API sits
behind Cloudflare), the failure would surface as 403/502 responses from the
function — the same proxy behaviour would then need revisiting. Client-side
routing would additionally need an SPA fallback that does not intercept
`/api/*` or asset requests; none exists yet because the app is single-page
with hash-free but path-free navigation.
