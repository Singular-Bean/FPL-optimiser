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
