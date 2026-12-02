/**
 * Weighted-ownership scoring for a squad.
 *
 * A squad's "score" is the sum over its 15 players of selected_by_percent
 * multiplied by the bench weight of the player's role: starters count fully,
 * bench players count partially (see benchWeights.js). This is the number the
 * optimiser maximises, and the baseline the current squad is compared against.
 */
import { BENCH_WEIGHTS } from './benchWeights'

const ROLE_WEIGHTS = {
  starter: BENCH_WEIGHTS.starter,
  sub1: BENCH_WEIGHTS.sub1,
  sub2: BENCH_WEIGHTS.sub2,
  sub3: BENCH_WEIGHTS.sub3,
  subGk: BENCH_WEIGHTS.subGk,
}

/**
 * Score role assignments: [{element, role}, ...] where role is one of
 * starter/sub1/sub2/sub3/subGk. Returns null for unknown roles or empty
 * input; missing ownership counts as zero.
 */
export function weightedOwnershipFromRoles(rows, ownershipById) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  let total = 0
  for (const row of rows) {
    const weight = ROLE_WEIGHTS[row.role]
    if (weight === undefined) return null
    total += (ownershipById.get(row.element) ?? 0) * weight
  }
  return total
}

// Every valid FPL starting formation (defenders 3-5, midfielders 2-5,
// forwards 1-3, outfield total 10), in a fixed order for determinism.
const VALID_FORMATIONS = []
for (let defenders = 3; defenders <= 5; defenders += 1) {
  for (let midfielders = 2; midfielders <= 5; midfielders += 1) {
    for (let forwards = 1; forwards <= 3; forwards += 1) {
      if (defenders + midfielders + forwards === 10) {
        VALID_FORMATIONS.push({ defenders, midfielders, forwards })
      }
    }
  }
}

/**
 * Best valid arrangement of a fixed 15-man squad: the starting XI and bench
 * order that maximise the weighted ownership score.
 *
 * Exact by construction: for a fixed formation the best XI takes the
 * most-owned players at each position (slots within a position are
 * interchangeable), the backup goalkeeper with the higher ownership starts,
 * and the bench order pairs the highest-ownership substitute with the
 * highest bench weight (rearrangement inequality). All eight formations are
 * enumerated and the best is kept, ties resolved by enumeration order.
 *
 * Used for the current squad's baseline so it is compared on the squad's
 * potential rather than the literal published picks layout, which can be
 * distorted by automatic substitutions and manual bench ordering.
 *
 * @param {Array<{element: number, position: number}>} players - the 15 owned players
 * @param {Map<number, number>} ownershipById - selected_by_percent per player
 * @returns {Array<{element, role, captain, viceCaptain}>|null} rows, or null
 *   when the positional composition is not a valid squad (2/5/5/3)
 */
export function optimiseArrangement(players, ownershipById) {
  if (!Array.isArray(players)) return null
  const byOwnership = (a, b) =>
    (ownershipById.get(b.element) ?? 0) - (ownershipById.get(a.element) ?? 0) ||
    a.element - b.element
  const byPosition = (position) =>
    players.filter((player) => player.position === position).sort(byOwnership)
  const goalkeepers = byPosition(1)
  const defenders = byPosition(2)
  const midfielders = byPosition(3)
  const forwards = byPosition(4)
  if (
    goalkeepers.length !== 2 ||
    defenders.length !== 5 ||
    midfielders.length !== 5 ||
    forwards.length !== 3
  ) {
    return null
  }

  let best = null
  for (const formation of VALID_FORMATIONS) {
    const starters = [
      goalkeepers[0],
      ...defenders.slice(0, formation.defenders),
      ...midfielders.slice(0, formation.midfielders),
      ...forwards.slice(0, formation.forwards),
    ]
    const outfieldBench = [
      ...defenders.slice(formation.defenders),
      ...midfielders.slice(formation.midfielders),
      ...forwards.slice(formation.forwards),
    ].sort(byOwnership)
    const rows = [
      ...starters.map((player) => ({ element: player.element, role: 'starter' })),
      { element: goalkeepers[1].element, role: 'subGk' },
      ...outfieldBench.map((player, index) => ({ element: player.element, role: `sub${index + 1}` })),
    ]
    const score = weightedOwnershipFromRoles(rows, ownershipById)
    if (score !== null && (best === null || score > best.score)) {
      best = { rows, score }
    }
  }
  if (!best) return null

  // Captaincy is display-only: the two most-owned starters.
  const startersByOwnership = best.rows
    .filter((row) => row.role === 'starter')
    .sort((a, b) => (ownershipById.get(b.element) ?? 0) - (ownershipById.get(a.element) ?? 0) || a.element - b.element)
  const captainId = startersByOwnership[0]?.element ?? null
  const viceId = startersByOwnership[1]?.element ?? null
  return best.rows.map((row) => ({
    ...row,
    captain: row.element === captainId,
    viceCaptain: row.element === viceId,
  }))
}
