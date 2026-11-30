/**
 * Pure FPL data transformations. No React, no network access —
 * kept independent so they can be unit tested with plain fixtures.
 */

const UNKNOWN_LABEL = 'Unknown'
const MISSING_VALUE_LABEL = '—'

/**
 * Convert an FPL price in integer tenths of a million
 * (75 means £7.5m) into a number of millions.
 * Returns null for missing or non-numeric values rather than coercing to zero.
 * @returns {number|null}
 */
export function priceToMillions(nowCost) {
  if (typeof nowCost !== 'number' || Number.isNaN(nowCost)) return null
  return nowCost / 10
}

/** Format a tenths-of-a-million price for display, e.g. 75 -> "£7.5m". */
export function formatPrice(nowCost) {
  const millions = priceToMillions(nowCost)
  return millions === null ? MISSING_VALUE_LABEL : `£${millions.toFixed(1)}m`
}

/**
 * Join player records (bootstrap `elements`) with team and position
 * metadata, sorted by total points descending (missing points last).
 * Returns plain display rows with no upstream field pollution.
 */
export function buildPlayerRows(bootstrap) {
  if (!bootstrap || !Array.isArray(bootstrap.elements)) return []

  const teamsById = new Map((bootstrap.teams ?? []).map((team) => [team.id, team]))
  const positionsById = new Map(
    (bootstrap.element_types ?? []).map((position) => [position.id, position]),
  )

  return bootstrap.elements
    .map((player) => ({
      id: player.id,
      webName: player.web_name ?? UNKNOWN_LABEL,
      teamName: teamsById.get(player.team)?.short_name ?? UNKNOWN_LABEL,
      position: positionsById.get(player.element_type)?.singular_name_short ?? UNKNOWN_LABEL,
      // Keep the integer tenths-of-a-million unit; format only for display.
      nowCost: player.now_cost ?? null,
      totalPoints: player.total_points ?? null,
    }))
    .sort((a, b) => (b.totalPoints ?? -1) - (a.totalPoints ?? -1))
}

/**
 * Pick the current and next gameweeks from bootstrap `events`.
 * Either may be null (e.g. between seasons, before fixtures are published).
 */
export function findCurrentAndNextGameweek(events) {
  if (!Array.isArray(events)) return { current: null, next: null }
  return {
    current: events.find((event) => event.is_current) ?? null,
    next: events.find((event) => event.is_next) ?? null,
  }
}

/**
 * Format an FPL deadline timestamp for display in UK time.
 * FPL deadline times are UTC ISO strings; the timezone is stated explicitly
 * so the display is unambiguous. Returns null for missing/invalid input.
 */
export function formatDeadline(deadlineTime) {
  if (!deadlineTime) return null
  const date = new Date(deadlineTime)
  if (Number.isNaN(date.getTime())) return null

  return date.toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/London',
    timeZoneName: 'short',
  })
}
