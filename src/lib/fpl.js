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
 * Parse `selected_by_percent`, which the API provides as a string
 * ("75.6"). Returns null for missing or unparseable values rather than
 * coercing to zero, so callers can distinguish "no data" from "unowned".
 * @returns {number|null}
 */
export function parseOwnershipPercent(selectedByPercent) {
  if (typeof selectedByPercent === 'number') {
    return Number.isNaN(selectedByPercent) ? null : selectedByPercent
  }
  if (typeof selectedByPercent !== 'string' || selectedByPercent.trim() === '') return null
  const parsed = Number.parseFloat(selectedByPercent)
  return Number.isNaN(parsed) ? null : parsed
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
 * Latest gameweek whose deadline has passed — the most recent one for which
 * squad picks are published. Determined from deadline timestamps so no
 * probing requests are needed; null before the season starts.
 */
export function findLatestStartedGameweek(events, now = new Date()) {
  if (!Array.isArray(events)) return null
  let latest = null
  for (const event of events) {
    const deadline = new Date(event.deadline_time)
    if (!Number.isNaN(deadline.getTime()) && deadline <= now) {
      latest = Number.isFinite(event.id) ? event.id : latest
    }
  }
  return latest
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

/** Bench-role display order: starting XI, then the bench in pick order. */
const ROLE_ORDER = { starter: 0, subGk: 1, sub1: 2, sub2: 3, sub3: 4 }

/**
 * Join squad members with player, price and ownership metadata for display.
 *
 * @param {Array<{element: number, role?: string}>} members - role rows from
 *   the arrangement helper or the optimiser (role defaults to starter)
 * @param {Map} playersById - bootstrap elements by id
 * @param {Map} teamsById - bootstrap teams by id
 * @param {Map} positionsById - bootstrap element_types by id
 * @param {Map} pricesById - price per id in tenths (estimated for owned)
 * @param {Map} ownershipById - selected_by_percent per id
 * @returns {Array} display rows sorted XI-first, bench-second
 */
export function buildSquadDisplayRows(members, { playersById, teamsById, positionsById, pricesById, ownershipById }) {
  if (!Array.isArray(members)) return []
  const rows = members.map((member) => {
    const player = playersById.get(member.element) ?? null
    const role = member.role ?? 'starter'
    return {
      id: member.element,
      name: player?.web_name ?? '—',
      teamName: teamsById.get(player?.team)?.short_name ?? '—',
      positionLabel: positionsById.get(player?.element_type)?.singular_name_short ?? '—',
      position: player?.element_type ?? null,
      price: pricesById.get(member.element) ?? member.cost ?? null,
      ownership: ownershipById.get(member.element) ?? null,
      role,
      captain: Boolean(member.captain ?? member.is_captain),
      viceCaptain: Boolean(member.viceCaptain ?? member.is_vice_captain),
    }
  })
  return rows.sort(
    (a, b) =>
      (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
      (a.position ?? 9) - (b.position ?? 9) ||
      b.ownership - a.ownership,
  )
}

const ROLE_LABELS = {
  starter: 'Starter',
  subGk: 'Sub GK',
  sub1: 'Sub 1',
  sub2: 'Sub 2',
  sub3: 'Sub 3',
}

/** Display label for a bench role. */
export function formatRole(role) {
  return ROLE_LABELS[role] ?? role
}
