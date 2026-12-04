/**
 * Transfer-versus-hold assessment.
 *
 * A single free transfer is only worth using if it beats the option value of
 * rolling it: with k+1 transfers next week, a bigger move may become possible
 * (e.g. a cheap bench swap that frees the budget a starter upgrade needs).
 *
 * The comparison (docs/team-optimiser-plan.md §12) runs the optimiser three
 * times on today's data:
 *
 *   A: best squad with k transfers from the current squad      (the move now)
 *   B: best squad with k+1 transfers from the current squad    (the roll)
 *   C: best squad with k transfers from A's resulting squad    (the follow-up)
 *
 * Two-week totals: transfer now = score(A) + score(C); hold = baseline + score(B)
 * where baseline is the current squad's best-arrangement score (a 0-transfer
 * optimiser run, so all values share one convention). The verdict:
 *
 *   transfer now  <=>  score(A) + score(C) > baseline + score(B)
 *                 <=>  2·gainNow + followUp > gainWithExtra
 *
 * Banking a gain a week earlier counts twice (it is on the pitch this week
 * AND embedded in next week's squad); the roll's advantage is whatever the
 * extra transfer unlocks. The model's one assumption is stationarity: next
 * week's prices and ownership are proxied by this week's, and the horizon is
 * one week — both stated in the UI. The truncated horizon biases slightly
 * toward holding, which matches how careful managers actually treat transfers.
 *
 * Pure module — no React, no network.
 */
import { optimiseSquad } from './optimiser'

// Gains smaller than this count as a tie, which resolves to holding: making
// a transfer that gains nothing is strictly worse than rolling it.
const TIE_TOLERANCE = 1e-6

/**
 * @param {object} inputs
 * @param {Array} inputs.pool - candidate player rows (pruned pool is fine)
 * @param {number} inputs.maxBudget - total funds in tenths
 * @param {Map<number, number>} [inputs.costById] - selling-price overrides for owned players
 * @param {number[]} inputs.ownedIds - currently owned player ids
 * @param {number} inputs.availableTransfers - free transfers available now (k)
 * @returns {{status: 'optimal', verdict: 'transfer'|'hold', margin, gainNow,
 *   gainWithExtra, followUp, transferBranch, holdBranch, result: object}
 *   | {status: 'infeasible'}}
 */
export function assessTransferDecision({
  pool,
  maxBudget,
  costById,
  ownedIds,
  availableTransfers,
}) {
  const run = (owned, transfers) =>
    optimiseSquad({ pool, maxBudget, costById, ownedIds: owned, allowedTransfers: transfers })

  const baseline = run(ownedIds, 0)
  const resultA = run(ownedIds, availableTransfers)
  const resultB = run(ownedIds, availableTransfers + 1)
  if (baseline.status !== 'optimal' || resultA.status !== 'optimal' || resultB.status !== 'optimal') {
    return { status: 'infeasible' }
  }

  // Next week, proxied: starting from A's squad with the rolled-down
  // transfer count. A's incoming players have no selling-price override, so
  // they are valued at their purchase price (market cost) — correct under
  // the no-price-movement assumption.
  const squadAIds = resultA.squad.map((row) => row.id)
  const resultC = run(squadAIds, availableTransfers)
  if (resultC.status !== 'optimal') {
    return { status: 'infeasible' }
  }

  const baselineScore = baseline.objective
  const gainNow = resultA.objective - baselineScore
  const gainWithExtra = resultB.objective - baselineScore
  const followUp = resultC.objective - resultA.objective
  const transferBranch = resultA.objective + resultC.objective
  const holdBranch = baselineScore + resultB.objective
  const margin = transferBranch - holdBranch

  return {
    status: 'optimal',
    verdict: margin > TIE_TOLERANCE ? 'transfer' : 'hold',
    margin,
    gainNow,
    gainWithExtra,
    followUp,
    transferBranch,
    holdBranch,
    result: resultA,
  }
}
