# FPL Web Application

## Project overview

Build a web application for exploring and analysing Fantasy Premier League (FPL) data using the public, unauthenticated FPL API. Initially, the application will run locally, but it should be straightforward to deploy to Vercel later.

The developer is experienced with Python, data analysis and programming generally, but is relatively new to JavaScript, React and web development. Assume programming competence. Briefly explain unfamiliar web-specific concepts and architectural decisions when they arise. Prefer code that is easy to understand, debug and maintain over clever or highly abstract solutions.

The precise product features will be defined iteratively by the developer. Do not invent a large feature set or implement speculative functionality.

## Technology stack

- Node.js: current LTS release.
- npm: package management; commit `package-lock.json`.
- Vite: development server and production build.
- React: functional components and hooks.
- JavaScript (ES modules), not TypeScript. Use `.js` and `.jsx` files; do not introduce `.ts` or `.tsx` files. Use JSDoc for non-obvious data contracts where useful.
- shadcn/ui: primary UI component library. Configure `components.json` with `"tsx": false` before generating components. Use the JavaScript installation instructions.
- Tailwind CSS: styling and layout, using the version supported by the installed shadcn/ui setup.
- TanStack Query (`@tanstack/react-query`): fetching, caching and managing remote data.
- Vitest: unit tests, particularly for analytical calculations and transformations.
- ESLint: linting, using the Vite React template configuration as a starting point.
- Vercel: optional future hosting.

Use compatible stable versions, rather than guessing version numbers. Add React Router only when multiple navigable pages are required. Use shadcn chart components (and their underlying charting library) when charts are required; do not install a charting library pre-emptively.

Do not introduce Next.js, Redux, a database, a Python backend, user authentication, or other infrastructure without a concrete requirement and discussion with the developer.

## Architecture

Use a single-page React application with a lightweight same-origin proxy for FPL requests. No application backend is required initially.

```text
React components / pages
        |
TanStack Query hooks
        |
FPL API client ----> /api/fpl/... (same origin)
                            |
                   Vite development proxy
                      or Vercel rewrite
                            |
                  Public FPL JSON API
```

Keep data fetching, analytical calculations and presentation separate. Use simple functions and modules, not unnecessary service classes or abstraction layers. Introduce abstractions when they solve an actual problem.

### FPL API access

Upstream base URL: `https://fantasy.premierleague.com/api/`

FPL does not normally provide the CORS headers needed for cross-origin browser access. Browser code must use relative URLs such as `/api/fpl/bootstrap-static/`, not the upstream URL directly. Do not use third-party public CORS proxies or `mode: "no-cors"`.

Configure the Vite development server with a proxy. For example, merge this into the existing `vite.config.js` alongside its React and Tailwind plugins and aliases:

```js
server: {
  proxy: {
    '/api/fpl': {
      target: 'https://fantasy.premierleague.com',
      changeOrigin: true,
      rewrite: path => path.replace(/^\/api\/fpl(?=\/|$)/, '/api'),
    },
  },
},
```

For an eventual Vercel deployment, start with an external rewrite in `vercel.json`:

```json
{
  "rewrites": [
    {
      "source": "/api/fpl/:path*",
      "destination": "https://fantasy.premierleague.com/api/:path*"
    }
  ]
}
```

The frontend API client must remain unchanged between environments. Verify upstream access and trailing-slash behaviour on deployment. An external rewrite may not work if FPL rejects requests from Vercel; use a small server-side function only if needed for request control, error handling, caching or access restrictions. Do not attempt to bypass upstream access restrictions.

Vite's development proxy is not part of the production build. If client-side routing is added, configure an appropriate SPA fallback on Vercel without intercepting API or asset requests.

Only request documented-by-observation public GET endpoints. Never collect FPL credentials, use private endpoints, forward user cookies, or store session tokens. The FPL public API does not require an API key. The developer's Z.ai API key is for Claude Code only and must never enter this project.

## FPL data

The FPL API is unofficially documented and may change between seasons. Inspect actual responses before relying on their schema or meaning. Do not assume that a field or endpoint exists based on its name alone.

Useful starting endpoints (paths relative to the upstream base URL):

| Endpoint | Purpose |
| --- | --- |
| `bootstrap-static/` | Players, teams, positions, gameweeks, game settings and aggregate statistics |
| `fixtures/` | Season fixtures and results |
| `fixtures/?event={gw}` | Fixtures for a particular gameweek |
| `element-summary/{playerId}/` | Individual player fixtures, gameweek history and previous-season summaries |
| `event/{gw}/live/` | Gameweek player statistics and points |
| `entry/{managerId}/` | Public manager information |
| `entry/{managerId}/history/` | Public manager gameweek and season history |
| `entry/{managerId}/event/{gw}/picks/` | Public gameweek squad, captaincy and related information, subject to availability |
| `entry/{managerId}/transfers/` | Public transfer history, subject to availability |
| `leagues-classic/{leagueId}/standings/` | Classic league standings, with pagination |

Not all endpoints are necessarily required. Fetch them only when the requested feature needs them.

Important data conventions:

- `bootstrap-static` is the starting point for player, team and gameweek metadata. Join records by IDs, not names; do not assume IDs remain stable across seasons.
- FPL prices such as `now_cost` are generally expressed in tenths of a million pounds: `75` means £7.5m. Keep integer units internally for price arithmetic where possible.
- Discover the current and next gameweeks from the API, rather than hard-coding them. Handle season transitions, unfinished fixtures, blank and double gameweeks.
- Distinguish missing, unavailable or not-yet-published data from zero. Treat provisional live points and bonus data accordingly.
- Public picks and transfers can be unavailable or incomplete for the current gameweek. Public data does not provide the current authenticated squad with exact purchase and selling prices for every player. Do not present estimates of private data as facts.
- Parse numeric strings explicitly when necessary. Handle nulls and missing fields. Interpret deadlines as timestamps, displaying them in a clearly identified timezone.
- League standings may require pagination. Avoid unbounded bulk retrieval and one-request-per-player patterns where aggregate data is sufficient.

## Project organisation

Start with a small, conventional directory structure. Create folders as needed, not merely to populate the structure.

```text
CLAUDE.md
README.md
package.json
vite.config.js
components.json
vercel.json                  # when deployment is configured
public/
src/
  main.jsx                   # React entry point and providers
  App.jsx                    # application shell
  index.css                  # Tailwind and shared theme
  api/
    fpl.js                   # HTTP client and endpoint functions
  hooks/                     # TanStack Query hooks, where reusable
  components/
    ui/                      # shadcn-generated components
    ...                      # application-specific components
  pages/                     # page-level components, when needed
  lib/                       # pure calculations, transformations and utilities
```

Keep tests next to the modules they test, using `*.test.js`. Put static test fixtures under a suitable test directory. Configure `@/` as an alias for `src/` if required by shadcn; use `jsconfig.json` for editor support rather than introducing TypeScript.

## Data fetching and state

- Use native `fetch` inside the FPL API client. Check `response.ok`, handle HTTP errors and parse JSON. Pass an `AbortSignal` from TanStack Query where appropriate.
- Use meaningful query keys such as `['fpl', 'bootstrap']` or `['fpl', 'element-summary', playerId]`.
- Cache and deduplicate requests using TanStack Query. Use endpoint-appropriate stale times; start with five minutes for bootstrap/fixture data and adjust to actual needs. Live scores may need shorter intervals when actively displayed.
- Avoid automatic aggressive polling, unbounded retries and parallel bulk requests. Handle rate limiting and upstream errors gracefully.
- Use React `useState` for local UI state; use context only for genuinely shared client state. Do not copy server data into React state unnecessarily.
- Derive filtered, sorted and calculated data from its inputs. Avoid using `useEffect` for derived state or routine data fetching. Memoise only where useful.
- Keep analytical functions independent of React and network access so they can be tested using ordinary JavaScript inputs and outputs.
- Use browser local storage only for non-sensitive user preferences if needed. Do not persist large API responses or build historical data storage unless requested.

## User interface

Use shadcn/ui components as the default for controls, tables, cards, dialogs, tabs, tooltips and other common UI elements. Add components with the shadcn CLI as needed. Check the JavaScript configuration before adding components. Keep generated UI primitives separate from application-specific components.

Aim for a clean, relatively compact, analytical dashboard rather than a marketing website. Prioritise readability of tables, statistics and charts. Use a consistent theme and sensible spacing. Make layouts usable on desktop and smaller screens, including horizontally scrollable wide tables where appropriate.

Always account for loading, error, empty and unavailable-data states. Keep controls accessible and keyboard usable. Format dates, prices, percentages and numeric precision consistently. Use UK English for visible text.

## Coding conventions

- Use ES module imports and exports, `const` by default, and `async`/`await` for asynchronous operations.
- Use descriptive camelCase identifiers for JavaScript functions and variables; PascalCase for React components. Preserve upstream field names when working directly with FPL responses.
- Prefer small, focused functions and components. Avoid large multipurpose files, unnecessary wrappers and premature abstractions.
- Follow the React Rules of Hooks. Treat props and state as immutable.
- Explain surprising code and domain assumptions in comments; do not comment obvious operations.
- Prefer straightforward, testable calculations. Do not silently coerce missing values to zero or hide failed requests.
- Use established dependencies where they solve a meaningful problem. Explain the purpose of significant new dependencies before introducing them.
- Do not commit credentials, `.env` secrets, `node_modules/`, `dist/` or personal IDE settings. Remember that `VITE_` environment variables are exposed to browser code.

## Testing and quality

Write unit tests for calculations, joins, sorting, filtering and tricky FPL rules as they are implemented. Cover relevant edge cases, such as missing player data and double gameweeks. Use small deterministic fixtures; do not depend on live FPL responses for automated unit tests.

Use the following npm commands, ensuring scripts exist in `package.json`:

```bash
npm run dev       # local development server
npm run build     # production build
npm run preview   # inspect built frontend; API proxy may need separate configuration
npm run lint      # ESLint
npm test          # Vitest, single run
```

Run relevant checks after changes. Do not claim tests or builds have passed unless they were actually run. For UI changes, check browser behaviour where tooling permits and state when it has not been verified.

## Working with Claude Code

- Treat this file as project guidance, not permission to implement unrelated functionality.
- For a new feature, briefly explain the intended approach and any consequential trade-offs. Ask for clarification only when an ambiguity materially affects the implementation.
- Make incremental changes, keeping the application runnable. Do not rewrite unrelated files or make destructive Git changes.
- Explain unfamiliar browser concepts, React patterns and tooling concisely when they become relevant. Do not explain basic programming concepts the developer already knows.
- Challenge requirements that are technically unsound or inconsistent with available FPL data. Flag assumptions, limitations and unverified behaviour.
- When using an unfamiliar API or library, consult its official documentation and inspect actual API responses rather than inventing capabilities.
- Maintain a concise README with installation, run commands, project overview and deployment notes as appropriate.
- After each implementation, summarise changes, checks performed and any remaining issues. Do not commit or deploy unless requested.

## Initial bootstrap task

When asked to initialise an empty project:

1. Check the repository contents and existing environment; preserve `CLAUDE.md` and any existing work.
2. Scaffold Vite with the React JavaScript template (not `react-ts`). Use npm and initialise/configure shadcn/ui for JavaScript and Tailwind, following current official instructions.
3. Configure the path alias, Vite FPL proxy, ESLint and Vitest. Add TanStack Query and its provider.
4. Create the minimal API client and a bootstrap-data query. Implement a small initial page showing the current/next gameweek and a table of players with team, position, price and total points. This is a connectivity and rendering smoke test, not a product specification.
5. Include loading/error states and test a simple pure data transformation, such as converting FPL price units or joining player and team records.
6. Verify local API access, run lint, tests and build, and record any failure or unverified behaviour. Update the README with how to start the application.
7. Stop after the minimal application is working. Let the developer decide subsequent features. Do not deploy to Vercel yet.

## Reference documentation

- Vite: https://vite.dev/guide/
- React: https://react.dev/learn
- shadcn/ui Vite setup: https://ui.shadcn.com/docs/installation/vite
- shadcn/ui JavaScript setup: https://ui.shadcn.com/docs/javascript
- Tailwind CSS: https://tailwindcss.com/docs
- TanStack Query: https://tanstack.com/query/latest/docs/framework/react/overview
- Vitest: https://vitest.dev/guide/
- Vercel rewrites: https://vercel.com/docs/routing/rewrites
- FPL API base: https://fantasy.premierleague.com/api/bootstrap-static/
- Community-maintained FPL API reference (not official): https://oas-official.whatthefpl.com/docs/using-the-api
