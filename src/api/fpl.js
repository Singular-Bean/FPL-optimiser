const BASE_PATH = '/api/fpl'

/**
 * Fetch a JSON document from the FPL API via the same-origin proxy
 * (Vite dev proxy locally, a Vercel rewrite in production).
 *
 * `path` is relative to the upstream API base URL, e.g. "bootstrap-static/".
 * The browser never talks to fantasy.premierleague.com directly, since the
 * upstream API does not send the CORS headers needed for that.
 */
export async function fetchFplJson(path, { signal } = {}) {
  const response = await fetch(`${BASE_PATH}/${path}`, { signal })

  if (!response.ok) {
    throw new Error(
      `FPL request failed: ${response.status} ${response.statusText} (${path})`,
    )
  }

  return response.json()
}

/** Season-wide metadata: players, teams, positions, gameweeks, settings. */
export function getBootstrapStatic({ signal } = {}) {
  return fetchFplJson('bootstrap-static/', { signal })
}

/** Public manager profile: name, started/current gameweek, deadline funds. */
export function getEntry(managerId, { signal } = {}) {
  return fetchFplJson(`entry/${managerId}/`, { signal })
}

/** Manager's gameweek history (bank, team value, chip usage) and past seasons. */
export function getEntryHistory(managerId, { signal } = {}) {
  return fetchFplJson(`entry/${managerId}/history/`, { signal })
}

/** Manager's transfer ledger with the prices paid and received (tenths). */
export function getEntryTransfers(managerId, { signal } = {}) {
  return fetchFplJson(`entry/${managerId}/transfers/`, { signal })
}

/** Published squad for a gameweek. 404s before that gameweek's deadline. */
export function getEntryPicks(managerId, gameweek, { signal } = {}) {
  return fetchFplJson(`entry/${managerId}/event/${gameweek}/picks/`, { signal })
}

/**
 * Per-player detail, including finished-gameweek history rows with `value`
 * (the player's price that gameweek) — the basis of the selling-price
 * estimates. Only requested for the squad's players.
 */
export function getElementSummary(playerId, { signal } = {}) {
  return fetchFplJson(`element-summary/${playerId}/`, { signal })
}
