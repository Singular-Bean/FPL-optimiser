/**
 * FPL squad optimisation: find the 15-man squad with the highest weighted
 * ownership (`selected_by_percent` scaled by bench weights) subject to FPL
 * squad rules, via mixed-integer linear programming.
 *
 * Formulation and solver decision are documented in
 * docs/team-optimiser-plan.md §5. The solver is javascript-lp-solver; the
 * implementation works around four of its observed quirks:
 *   1. coefficient maps stay sparse — explicit zeros produced infeasibility;
 *   2. every constraint must have at least one variable coefficient;
 *   3. a floor (min bound) on the objective's own key reports infeasible —
 *      floors always use duplicated keys;
 *   4. malformed models can return constraint-violating assignments, so the
 *      solution of every stage is re-validated independently.
 *
 * Pure module — no React, no network. Prices and ownership are integer
 * tenths; the optimisation objective is scaled integer units
 * (ownership tenths × weight × 10,000) so tie-break floors are exact.
 */
import solver from 'javascript-lp-solver'
import { BENCH_WEIGHTS } from './benchWeights'
import { parseOwnershipPercent } from './fpl'

// Objective coefficients in scaled integer units. BENCH_WEIGHTS are floats
// (0.6955 etc.); multiplying ownership tenths by weight × 10,000 keeps every
// objective value an exact integer.
const SCORE_WEIGHTS = {
  starter: Math.round(BENCH_WEIGHTS.starter * 10000),
  sub1: Math.round(BENCH_WEIGHTS.sub1 * 10000),
  sub2: Math.round(BENCH_WEIGHTS.sub2 * 10000),
  sub3: Math.round(BENCH_WEIGHTS.sub3 * 10000),
  subGk: Math.round(BENCH_WEIGHTS.subGk * 10000),
}

// Minimum gap between two distinct objective values: one ownership tenth in
// the lowest-weighted role (sub GK). Floors use half of this as tolerance.
const MIN_OBJECTIVE_GAP = SCORE_WEIGHTS.subGk

// Base for the inverted cost objective (cheap = base − cost, maximised).
// FPL prices are far below this, so `cheap` stays a positive coefficient,
// which the solver requires for reliable maximisation.
const CHEAPNESS_BASE = 2000

// Role variables per player, restricted by position the same way FPL is:
// goalkeepers can start or be the substitute goalkeeper; outfielders can
// start or fill bench slots 1-3. This keeps bench-GK a goalkeeper without a
// separate constraint and shrinks the model.
const STARTER_ROLE = { suffix: 's', slot: 'starters', scoreWeight: SCORE_WEIGHTS.starter }
const OUTFIELD_BENCH_ROLES = [
  { suffix: 'b1', slot: 'bench1', scoreWeight: SCORE_WEIGHTS.sub1 },
  { suffix: 'b2', slot: 'bench2', scoreWeight: SCORE_WEIGHTS.sub2 },
  { suffix: 'b3', slot: 'bench3', scoreWeight: SCORE_WEIGHTS.sub3 },
]
const ROLES_BY_POSITION = {
  1: [STARTER_ROLE, { suffix: 'gk', slot: 'benchGk', scoreWeight: SCORE_WEIGHTS.subGk }],
  2: [STARTER_ROLE, ...OUTFIELD_BENCH_ROLES],
  3: [STARTER_ROLE, ...OUTFIELD_BENCH_ROLES],
  4: [STARTER_ROLE, ...OUTFIELD_BENCH_ROLES],
}

const ROLE_BY_SUFFIX = { s: 'starter', b1: 'sub1', b2: 'sub2', b3: 'sub3', gk: 'subGk' }

const FORMATION_CONSTRAINT_BY_POSITION = { 2: 'defStarters', 3: 'midStarters', 4: 'fwdStarters' }
const SQUAD_TOTAL_CONSTRAINT_BY_POSITION = { 1: 'gkTotal', 2: 'defTotal', 3: 'midTotal', 4: 'fwdTotal' }

/** Flatten bootstrap `elements` into optimiser player rows. */
export function buildPlayerPool(elements) {
  if (!Array.isArray(elements)) return []
  return elements
    .map((element) => {
      const ownership = parseOwnershipPercent(element.selected_by_percent) ?? 0
      return {
        id: element.id,
        name: element.web_name,
        position: element.element_type,
        team: element.team,
        cost: element.now_cost,
        ownership,
        ownershipTenths: Math.round(ownership * 10),
      }
    })
    .filter((player) => Number.isFinite(player.id) && Number.isFinite(player.cost))
}

/**
 * Reduce the candidate pool without losing optimality:
 *   - every owned player (they are constrained by the retention rule);
 *   - per position, players not dominated on (ownership >=, cost <=);
 *   - per position and club, the top three by ownership (a dominator can be
 *     blocked by the three-per-club limit);
 *   - per position, the three cheapest (budget enablers).
 */
export function pruneCandidates(pool, { ownedIds = [] } = {}) {
  const owned = new Set(ownedIds)
  const byPosition = new Map()
  for (const player of pool) {
    if (!byPosition.has(player.position)) byPosition.set(player.position, [])
    byPosition.get(player.position).push(player)
  }
  const kept = new Set(owned)
  for (const players of byPosition.values()) {
    for (const candidate of players) {
      const dominated = players.some(
        (other) =>
          other.id !== candidate.id &&
          other.ownership >= candidate.ownership &&
          other.cost <= candidate.cost &&
          (other.ownership > candidate.ownership || other.cost < candidate.cost),
      )
      if (!dominated) kept.add(candidate.id)
    }
    const byClub = new Map()
    for (const player of players) {
      if (!byClub.has(player.team)) byClub.set(player.team, [])
      byClub.get(player.team).push(player)
    }
    for (const clubPlayers of byClub.values()) {
      clubPlayers
        .sort((a, b) => b.ownership - a.ownership)
        .slice(0, 3)
        .forEach((player) => kept.add(player.id))
    }
    players
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 3)
      .forEach((player) => kept.add(player.id))
  }
  return pool.filter((player) => kept.has(player.id))
}

/**
 * Build a stage model.
 *
 * Only solver-safe shapes are used (empirically established during the
 * spike and later debugging): the objective is always a maximisation over
 * non-negative coefficients, and every floor is a min bound on a duplicated
 * key — never on the objective's own key, and never inside a minimisation.
 * Tie-break objectives are therefore inverted into positive quantities:
 * keepGood = 31 − keep (higher = fewer transfers out) and
 * cheap = 2000 − cost (higher = cheaper squad).
 */
function buildModel({ pool, maxBudget, ownedIds = [], minRetained, optimise, floors = {} }) {
  const ownedSet = new Set(ownedIds)
  const constraints = {
    budget: { max: maxBudget },
    gkTotal: { equal: 2 },
    defTotal: { equal: 5 },
    midTotal: { equal: 5 },
    fwdTotal: { equal: 3 },
    starters: { equal: 11 },
    bench1: { equal: 1 },
    bench2: { equal: 1 },
    bench3: { equal: 1 },
    benchGk: { equal: 1 },
    gkStarters: { equal: 1 },
    defStarters: { min: 3, max: 5 },
    midStarters: { min: 2, max: 5 },
    fwdStarters: { min: 1, max: 3 },
  }
  for (const team of new Set(pool.map((player) => player.team))) {
    constraints[`club${team}`] = { max: 3 }
  }
  if (minRetained > 0) constraints.retained = { min: minRetained }
  Object.assign(constraints, floors)

  const variables = {}
  const binaries = {}
  for (const player of pool) {
    const formation = FORMATION_CONSTRAINT_BY_POSITION[player.position]
    const squadTotal = SQUAD_TOTAL_CONSTRAINT_BY_POSITION[player.position]
    const isOwned = ownedSet.has(player.id)
    const roles = ROLES_BY_POSITION[player.position]
    if (!roles) throw new Error(`Unknown player position ${player.position} for player ${player.id}`)
    for (const { suffix, slot, scoreWeight } of roles) {
      const name = `${player.id}_${suffix}`
      variables[name] = {
        score: player.ownershipTenths * scoreWeight,
        // Duplicated keys for floor constraints (solver quirk 3): every floor
        // key must have its own coefficients on the variables it applies to.
        scoreFloor: player.ownershipTenths * scoreWeight,
        // FPL prices top out around 160 tenths, so cheap stays positive.
        cheap: CHEAPNESS_BASE - player.cost,
        ...(optimise === 'keepGood' ? { keepGood: isOwned ? 30 : 29 } : {}),
        budget: player.cost,
        [slot]: 1,
        ...(player.position === 1 && suffix === 's' ? { gkStarters: 1 } : {}),
        ...(formation && suffix === 's' ? { [formation]: 1 } : {}),
        [squadTotal]: 1,
        [`club${player.team}`]: 1,
        ...(isOwned ? { retained: 1, retainedFloor: 1 } : {}),
      }
      binaries[name] = 1
    }
    constraints[`p${player.id}`] = { max: 1 }
    for (const { suffix } of roles) {
      variables[`${player.id}_${suffix}`][`p${player.id}`] = 1
    }
  }
  return { optimize: optimise, opType: 'max', constraints, variables, binaries }
}

/** Extract picked players with roles from a solver result object. */
function extractPicked(result, byId) {
  const picked = []
  for (const [key, value] of Object.entries(result)) {
    if (key === 'feasible' || key === 'result' || key === 'bounded' || key === 'isIntegral') continue
    if (!value || value < 0.5) continue
    const [idText, suffix] = key.split('_')
    const player = byId.get(Number(idText))
    if (!player) throw new Error(`Optimiser returned unknown variable ${key}`)
    picked.push({ ...player, role: ROLE_BY_SUFFIX[suffix] })
  }
  return picked
}

/**
 * Independent validation of a solver result against the FPL squad rules.
 * jsLPSolver can return constraint-violating assignments for malformed
 * models, so every stage's solution is checked before use.
 */
export function validatePicked(picked, { maxBudget, ownedIds = [], minRetained = 0 }) {
  const errors = []
  const owned = ownedIds instanceof Set ? ownedIds : new Set(ownedIds)
  const count = (predicate) => picked.filter(predicate).length
  const starterCount = (position) =>
    count((player) => player.role === 'starter' && player.position === position)

  if (picked.length !== 15) errors.push(`picked ${picked.length} players, expected 15`)
  if (count((player) => player.position === 1) !== 2) errors.push('squad must have 2 goalkeepers')
  if (count((player) => player.position === 2) !== 5) errors.push('squad must have 5 defenders')
  if (count((player) => player.position === 3) !== 5) errors.push('squad must have 5 midfielders')
  if (count((player) => player.position === 4) !== 3) errors.push('squad must have 3 forwards')
  if (count((player) => player.role === 'starter') !== 11) errors.push('starting XI must have 11 players')
  if (starterCount(1) !== 1) errors.push('starting XI must have exactly 1 goalkeeper')
  if (count((player) => player.role === 'subGk') !== 1) errors.push('bench must have exactly 1 goalkeeper')
  if (!(starterCount(2) >= 3 && starterCount(2) <= 5)) errors.push('defenders in XI must be 3-5')
  if (!(starterCount(3) >= 2 && starterCount(3) <= 5)) errors.push('midfielders in XI must be 2-5')
  if (!(starterCount(4) >= 1 && starterCount(4) <= 3)) errors.push('forwards in XI must be 1-3')

  const totalCost = picked.reduce((sum, player) => sum + player.cost, 0)
  if (totalCost > maxBudget) errors.push(`squad cost ${totalCost} exceeds budget ${maxBudget}`)
  const clubCounts = new Map()
  for (const player of picked) {
    clubCounts.set(player.team, (clubCounts.get(player.team) ?? 0) + 1)
  }
  for (const [team, squadCount] of clubCounts) {
    if (squadCount > 3) errors.push(`club ${team} has ${squadCount} players, max 3`)
  }
  const retained = picked.filter((player) => owned.has(player.id)).length
  if (minRetained > 0 && retained < minRetained) {
    errors.push(`retained ${retained} players, minimum ${minRetained}`)
  }
  return { errors, totalCost, retained }
}

/**
 * Weighted ownership of picked rows in solver-scaled units
 * (ownership tenths × weight × 10,000), as used by the score-floor stages.
 */
function scaledObjective(picked) {
  const weightByRole = {
    starter: SCORE_WEIGHTS.starter,
    sub1: SCORE_WEIGHTS.sub1,
    sub2: SCORE_WEIGHTS.sub2,
    sub3: SCORE_WEIGHTS.sub3,
    subGk: SCORE_WEIGHTS.subGk,
  }
  return picked.reduce((sum, player) => sum + player.ownershipTenths * weightByRole[player.role], 0)
}

/**
 * The same value in true ownership-percentage units: ownership tenths
 * contribute a tenth each and the weights carry an extra ×10,000, so the
 * solver-scaled objective overstates the score by 100,000×.
 */
function objectiveInOwnershipUnits(picked) {
  return scaledObjective(picked) / 100000
}

function solveStage(model) {
  const result = solver.Solve(model)
  return result.feasible ? result : null
}

/**
 * Optimise a squad.
 *
 * @param {object} inputs
 * @param {Array} inputs.pool - player rows from buildPlayerPool (may be pruned)
 * @param {number} inputs.maxBudget - tenths of a million
 * @param {Map<number, number>} [inputs.costById] - per-player cost overrides
 *   (estimated selling prices for owned players); defaults to market cost
 * @param {number[]} [inputs.ownedIds] - currently owned player ids
 * @param {number|null} [inputs.allowedTransfers] - null optimises a fresh
 *   £100m-style squad (cost tie-break only); a number applies the retention
 *   constraint and the fewest-transfers tie-break
 * @returns {{status: 'optimal'|'infeasible', squad, objective, totalCost, retainedCount}}
 */
export function optimiseSquad({ pool, maxBudget, costById, ownedIds = [], allowedTransfers = null }) {
  const ownedSet = new Set(ownedIds)
  const effectiveCost = (player) => costById?.get(player.id) ?? player.cost
  const pricedPool = pool.map((player) => ({ ...player, cost: effectiveCost(player) }))
  const byId = new Map(pricedPool.map((player) => [player.id, player]))
  const minRetained =
    allowedTransfers === null ? 0 : Math.max(0, Math.min(15, 15 - allowedTransfers))
  const tieBreakByKeep = allowedTransfers !== null && ownedIds.length > 0

  const stageOptions = { maxBudget, ownedIds, minRetained }

  // Stage 1: maximise weighted ownership.
  const stage1 = solveStage(buildModel({ pool: pricedPool, ...stageOptions, optimise: 'score' }))
  if (!stage1) return { status: 'infeasible' }
  let picked = extractPicked(stage1, byId)
  const stage1Check = validatePicked(picked, stageOptions)
  if (stage1Check.errors.length > 0) {
    throw new Error(`Optimiser stage 1 produced an invalid squad: ${stage1Check.errors.join('; ')}`)
  }
  const objectiveScaled = scaledObjective(picked)
  const scoreFloor = { min: objectiveScaled - Math.ceil(MIN_OBJECTIVE_GAP / 2) }

  // Stage 2 (transfers mode): among score-optimal squads, the fewest
  // transfers out, via the inverted keepGood objective.
  if (tieBreakByKeep) {
    const stage2 = solveStage(
      buildModel({
        pool: pricedPool,
        ...stageOptions,
        optimise: 'keepGood',
        floors: { scoreFloor },
      }),
    )
    if (!stage2) throw new Error('Optimiser stage 2 (fewest transfers) was unexpectedly infeasible')
    picked = extractPicked(stage2, byId)
    const stage2Check = validatePicked(picked, stageOptions)
    if (stage2Check.errors.length > 0) {
      throw new Error(`Optimiser stage 2 produced an invalid squad: ${stage2Check.errors.join('; ')}`)
    }
  }
  const retainedCount = picked.filter((player) => ownedSet.has(player.id)).length

  // Stage 3: among the surviving squads, the cheapest, via the inverted
  // cheap objective. The retention outcome of stage 2 is pinned with a
  // duplicated floor key.
  const stage3Floors = tieBreakByKeep
    ? {
        scoreFloor,
        retainedFloor: { min: retainedCount - 0.5 },
      }
    : { scoreFloor }
  const stage3 = solveStage(buildModel({ pool: pricedPool, ...stageOptions, optimise: 'cheap', floors: stage3Floors }))
  if (!stage3) throw new Error('Optimiser stage 3 (lowest cost) was unexpectedly infeasible')
  picked = extractPicked(stage3, byId)
  const stage3Check = validatePicked(picked, stageOptions)
  if (stage3Check.errors.length > 0) {
    throw new Error(`Optimiser stage 3 produced an invalid squad: ${stage3Check.errors.join('; ')}`)
  }

  // Captaincy is display-only and does not affect the objective: the two
  // starting players with the highest ownership captain and vice-captain.
  const starters = picked
    .filter((player) => player.role === 'starter')
    .sort((a, b) => b.ownershipTenths - a.ownershipTenths || a.id - b.id)
  const captainId = starters[0]?.id ?? null
  const viceId = starters[1]?.id ?? null
  const squad = picked.map((player) => ({
    ...player,
    captain: player.id === captainId,
    viceCaptain: player.id === viceId,
  }))

  return {
    status: 'optimal',
    squad: squad.sort(
      (a, b) =>
        a.role.localeCompare(b.role) || a.position - b.position || b.ownershipTenths - a.ownershipTenths,
    ),
    objective: objectiveInOwnershipUnits(picked),
    totalCost: stage3Check.totalCost,
    retainedCount,
  }
}
