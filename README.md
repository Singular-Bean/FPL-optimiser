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
- `src/App.jsx` — current page: current/next gameweek and a player table

Data fetching is cached by TanStack Query with a five-minute stale time for
bootstrap data; no polling, one retry on failure.

## Deployment notes (not yet configured)

For Vercel, an external rewrite in `vercel.json` can map `/api/fpl/:path*` to
the upstream API so the frontend client stays unchanged. Whether FPL accepts
requests proxied from Vercel needs to be verified at deployment time; a small
server-side function is the fallback if the rewrite is rejected. Client-side
routing would also need an SPA fallback that does not intercept API or asset
requests.
