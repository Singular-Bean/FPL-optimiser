import { describe, expect, it } from 'vitest'
import { assessTransferDecision } from './transferDecision'

/** Test player factory: ownership in percent, cost in tenths of a million.
 * Each player gets their own club so the club limit never binds in scenarios. */
function player(id, position, cost, ownership) {
  return {
    id,
    name: `P${id}`,
    position,
    team: id,
    cost,
    ownership,
    ownershipTenths: Math.round(ownership * 10),
  }
}

// A complete owned squad. Starter/bench split for the outfield: the bench
// holds d4 (10%), m5 (10%) and d5 (8%) in the best arrangement.
function ownedSquad() {
  return [
    player(1, 1, 50, 30), // g1
    player(2, 1, 45, 5), // g2 (sub GK)
    player(3, 2, 50, 40), // d1 starter
    player(4, 2, 50, 25), // d2 starter
    player(5, 2, 45, 20), // d3 starter
    player(6, 2, 45, 10), // d4 bench
    player(7, 2, 45, 8), // d5 bench
    player(8, 3, 55, 35), // m1 starter
    player(9, 3, 50, 25), // m2 starter
    player(10, 3, 45, 20), // m3 starter
    player(11, 3, 45, 15), // m4 bench
    player(12, 3, 45, 10), // m5 bench
    player(13, 4, 60, 45), // f1 starter
    player(14, 4, 45, 25), // f2 starter
    player(15, 4, 40, 10), // f3 starter
  ]
}

const OWNED_IDS = ownedSquad().map((p) => p.id)

describe('assessTransferDecision', () => {
  it('says hold when the roll unlocks a bigger package than banking the gain', () => {
    // One free transfer. A bench upgrade is available now (~+7 weighted);
    // a 90%-owned star striker costs more than the bank allows, but selling
    // a strong starter for a cheap filler frees exactly enough. That package
    // needs both transfers, so it is out of reach this week and (with one
    // transfer remaining next week) out of reach after banking the bench move.
    const pool = [
      ...ownedSquad(),
      player(101, 2, 45, 20), // bench upgrade target
      player(102, 3, 90, 90), // star midfielder
      player(103, 2, 40, 5), // cheap defender (package enabler)
    ]
    const bank = 30
    const assessment = assessTransferDecision({
      pool,
      maxBudget: ownedSquad().reduce((sum, p) => sum + p.cost, 0) + bank,
      ownedIds: OWNED_IDS,
      availableTransfers: 1,
    })
    expect(assessment.status).toBe('optimal')
    expect(assessment.verdict).toBe('hold')
    expect(assessment.gainNow).toBeGreaterThan(0)
    // With two transfers the optimiser reaches the star (and reshapes the
    // arrangement) for far more than the bench move banks now.
    expect(assessment.gainWithExtra).toBeGreaterThan(30)
    // The star still costs more than the remaining bank after the bench
    // move, so next week's single transfer adds little.
    expect(assessment.followUp).toBeLessThan(8)
    expect(assessment.margin).toBeLessThan(0)
  })

  it('says transfer when the move banks a gain the roll cannot beat', () => {
    // Same squad, more bank: the star is affordable as a single move now, and
    // the bench upgrade remains available next week either way. Transferring
    // now reaches the fully improved squad one week earlier.
    const pool = [
      ...ownedSquad(),
      player(101, 2, 45, 20), // bench upgrade target
      player(102, 3, 90, 90), // star midfielder
    ]
    const bank = 40
    const assessment = assessTransferDecision({
      pool,
      maxBudget: ownedSquad().reduce((sum, p) => sum + p.cost, 0) + bank,
      ownedIds: OWNED_IDS,
      availableTransfers: 1,
    })
    expect(assessment.status).toBe('optimal')
    expect(assessment.verdict).toBe('transfer')
    // Best single move: the star replaces the 35% starter (+55 points).
    expect(assessment.gainNow).toBeGreaterThan(40)
    // The extra transfer only adds the bench upgrade — no package move exists.
    expect(assessment.gainWithExtra).toBeGreaterThan(assessment.gainNow)
    expect(assessment.gainWithExtra).toBeLessThan(assessment.gainNow + 15)
    expect(assessment.followUp).toBeGreaterThan(5) // bench upgrade next week
    expect(assessment.margin).toBeGreaterThan(40)
  })

  it('says hold and reports a zero gain when no improving move exists', () => {
    const assessment = assessTransferDecision({
      pool: ownedSquad(),
      maxBudget: ownedSquad().reduce((sum, p) => sum + p.cost, 0) + 30,
      ownedIds: OWNED_IDS,
      availableTransfers: 1,
    })
    expect(assessment.status).toBe('optimal')
    expect(assessment.verdict).toBe('hold')
    expect(assessment.gainNow).toBeCloseTo(0, 6)
    expect(assessment.margin).toBeLessThanOrEqual(0)
  })

  it('reports infeasible when even the baseline squad cannot be built', () => {
    const assessment = assessTransferDecision({
      pool: ownedSquad(),
      maxBudget: 300,
      ownedIds: OWNED_IDS,
      availableTransfers: 1,
    })
    expect(assessment.status).toBe('infeasible')
  })
})
