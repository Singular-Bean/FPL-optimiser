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

## Deployment notes (not yet configured)

For Vercel, an external rewrite in `vercel.json` can map `/api/fpl/:path*` to
the upstream API so the frontend client stays unchanged. Whether FPL accepts
requests proxied from Vercel needs to be verified at deployment time; a small
server-side function is the fallback if the rewrite is rejected. Client-side
routing would also need an SPA fallback that does not intercept API or asset
requests.
