import { describe, expect, it } from 'vitest'
import { bootstrapGw12 } from './__fixtures__/bootstrap-gw12-snapshot.js'
import { manager133766Gw12 } from './__fixtures__/manager133766-gw12.js'
import { weightedOwnershipFromRoles } from './ownership'
import { deriveSellingPrices, reconstructOwnedSquad } from './squad'
import {
  buildPlayerPool,
  optimiseSquad,
  pruneCandidates,
  validatePicked,
} from './optimiser'

/** Test player factory: ownership in percent, cost in tenths of a million. */
function player(id, position, team, cost, ownership) {
  return { id, name: `P${id}`, position, team, cost, ownership, ownershipTenths: Math.round(ownership * 10) }
}

function roleOf(squad, id) {
  const row = squad.find((player) => player.id === id)
  if (!row) throw new Error(`player ${id} not in squad`)
  return row.role
}

/** The complete forced pool: exactly 15 players, so every pick is determined. */
function forcedPool() {
  return [
    player(1, 1, 1, 50, 40),
    player(2, 1, 2, 45, 10),
    player(3, 2, 3, 45, 30),
    player(4, 2, 3, 45, 25),
    player(5, 2, 4, 40, 20),
    player(6, 2, 4, 40, 10),
    player(7, 2, 5, 40, 8),
    player(8, 3, 6, 50, 50),
    player(9, 3, 6, 45, 40),
    player(10, 3, 7, 40, 30),
    player(11, 3, 7, 40, 20),
    player(12, 3, 8, 35, 10),
    player(13, 4, 9, 60, 60),
    player(14, 4, 10, 45, 30),
    player(15, 4, 11, 40, 5),
  ]
}

describe('buildPlayerPool', () => {
  it('parses API rows into optimiser players', () => {
    const pool = buildPlayerPool([
      { id: 1, web_name: 'Haaland', element_type: 4, team: 15, now_cost: 157, selected_by_percent: '75.6' },
    ])
    expect(pool[0]).toMatchObject({ id: 1, name: 'Haaland', position: 4, team: 15, cost: 157, ownership: 75.6, ownershipTenths: 756 })
  })

  it('treats missing ownership as zero and drops rows without a price', () => {
    const pool = buildPlayerPool([
      { id: 2, web_name: 'A', element_type: 1, team: 1, now_cost: 40, selected_by_percent: null },
      { id: 3, web_name: 'B', element_type: 1, team: 1, now_cost: null, selected_by_percent: '5' },
    ])
    expect(pool).toHaveLength(1)
    expect(pool[0].ownershipTenths).toBe(0)
  })
})

describe('pruneCandidates', () => {
  it('keeps owned players, the Pareto frontier, per-club bests and enablers', () => {
    const pool = [
      player(1, 1, 1, 50, 40),
      player(2, 1, 2, 45, 10),
      // dominated by player 1 (higher ownership, lower cost) but cheapest at its position
      player(3, 1, 3, 40, 5),
      // dominated by player 4, but owned so must be kept
      player(4, 3, 4, 50, 30),
      player(5, 3, 4, 40, 35),
      player(6, 3, 5, 60, 35),
    ]
    const pruned = pruneCandidates(pool, { ownedIds: [4] })
    const ids = new Set(pruned.map((player) => player.id))
    expect(ids.has(4)).toBe(true) // owned
    expect(ids.has(3)).toBe(true) // cheapest enabler
    expect(ids.has(1)).toBe(true) // Pareto
    expect(ids.has(5)).toBe(true) // Pareto
    expect(ids.has(6)).toBe(true) // Pareto (equal ownership, higher cost -> kept by club/top rules)
  })

  it('never drops a player below the squad requirements', () => {
    const pool = forcedPool()
    const pruned = pruneCandidates(pool)
    expect(pruned.length).toBeGreaterThanOrEqual(15)
    const result = optimiseSquad({ pool: pruned, maxBudget: 1000 })
    expect(result.status).toBe('optimal')
  })
})

describe('optimiseSquad on a fully forced pool', () => {
  const result = optimiseSquad({ pool: forcedPool(), maxBudget: 1000 })

  it('picks all fifteen players', () => {
    expect(result.status).toBe('optimal')
    expect(result.squad).toHaveLength(15)
  })

  it('starts the better goalkeeper and benches the other as sub GK', () => {
    expect(roleOf(result.squad, 1)).toBe('starter')
    expect(roleOf(result.squad, 2)).toBe('subGk')
  })

  it('benches the lowest-ownership outfield players, worst bench player on sub 3', () => {
    // The three lowest-ownership outfielders (8%, 10%, 5%) sit out; the 5%
    // forward must take sub 3, the lowest-weighted outfield bench slot.
    expect(roleOf(result.squad, 15)).toBe('sub3')
    const benchOutfield = result.squad
      .filter((row) => row.role !== 'starter' && row.role !== 'subGk')
      .map((row) => row.id)
    expect(benchOutfield).toContain(7) // DEF on 8%
    expect(benchOutfield).toHaveLength(3)
    // One of the two 10% outfielders (6 or 12) completes the bench - a tie,
    // so only the set is asserted.
    expect(benchOutfield.some((id) => id === 6 || id === 12)).toBe(true)
    expect(roleOf(result.squad, 13)).toBe('starter')
  })

  it('captains the highest-ownership starter', () => {
    const captain = result.squad.find((row) => row.captain)
    const vice = result.squad.find((row) => row.viceCaptain)
    expect(captain.id).toBe(13)
    expect(vice.id).toBe(8)
  })

  it('reports the objective in ownership-percentage units', () => {
    // The weighted score of any 15-man squad is at most the plain ownership
    // sum (378 here); a bad unit conversion reports roughly ten times that.
    expect(result.objective).toBeGreaterThan(350)
    expect(result.objective).toBeLessThanOrEqual(378)
    expect(result.totalCost).toBeLessThanOrEqual(1000)
  })

  it('objective matches the UI scoring path (rows keyed by id, not element)', () => {
    // Regression guard: the UI scores rows via weightedOwnershipFromRoles,
    // which reads `element`; a keying mismatch silently scores zero.
    const score = weightedOwnershipFromRoles(
      result.squad.map((row) => ({ element: row.id, role: row.role })),
      new Map(result.squad.map((row) => [row.id, row.ownership])),
    )
    expect(score).not.toBe(0)
    expect(Math.abs(score - result.objective)).toBeLessThan(0.5)
  })

  it('returns infeasible when the budget cannot cover the forced pool', () => {
    expect(optimiseSquad({ pool: forcedPool(), maxBudget: 300 }).status).toBe('infeasible')
  })
})

describe('optimiseSquad rule enforcement', () => {
  it('respects the three-per-club limit', () => {
    const pool = [
      player(1, 1, 11, 50, 40),
      player(2, 1, 2, 45, 10),
      // four strong defenders from club 1: only three may be picked
      player(3, 2, 1, 45, 30),
      player(4, 2, 1, 45, 28),
      player(5, 2, 1, 45, 26),
      player(6, 2, 1, 45, 24),
      player(7, 2, 2, 40, 12),
      player(8, 2, 2, 40, 10),
      player(9, 3, 3, 50, 50),
      player(10, 3, 4, 45, 40),
      player(11, 3, 5, 40, 30),
      player(12, 3, 6, 40, 20),
      player(13, 3, 7, 40, 10),
      player(14, 4, 8, 60, 60),
      player(15, 4, 9, 45, 30),
      player(16, 4, 10, 40, 5),
    ]
    const result = optimiseSquad({ pool, maxBudget: 1000 })
    expect(result.status).toBe('optimal')
    const club1Defenders = result.squad.filter((row) => row.position === 2 && row.team === 1)
    expect(club1Defenders).toHaveLength(3)
    const validation = validatePicked(result.squad, { maxBudget: 1000 })
    expect(validation.errors).toEqual([])
  })
})

describe('optimiseSquad with transfers (feature 2)', () => {
  it('swaps exactly the worst owned player when one transfer is allowed', () => {
    const pool = forcedPool()
    const ownedIds = pool.map((player) => player.id)
    // A much better midfielder is available at the same price as the worst.
    pool.push(player(101, 3, 12, 35, 55))
    const budget = pool.reduce((sum, p) => (ownedIds.includes(p.id) ? sum + p.cost : sum), 0) + 10
    const result = optimiseSquad({ pool, maxBudget: budget, ownedIds, allowedTransfers: 1 })
    expect(result.status).toBe('optimal')
    expect(result.retainedCount).toBe(14)
    expect(result.squad.some((row) => row.id === 101)).toBe(true)
    expect(result.squad.some((row) => row.id === 12)).toBe(false)
  })

  it('prefers the owned twin when two players are otherwise identical', () => {
    const pool = [
      player(1, 1, 1, 50, 40),
      player(2, 1, 2, 45, 10),
      player(3, 2, 3, 45, 20),
      player(4, 2, 4, 45, 15),
      player(5, 2, 5, 45, 12),
      player(6, 2, 6, 45, 11),
      // 5th defender slot is a tie between owned 7 and unowned 8
      player(7, 2, 7, 45, 10.5),
      player(8, 2, 8, 45, 10.5),
      player(9, 3, 9, 50, 50),
      player(10, 3, 10, 45, 45),
      player(11, 3, 11, 45, 44),
      player(12, 3, 12, 45, 43),
      player(13, 3, 13, 45, 42),
      player(14, 4, 14, 60, 60),
      player(15, 4, 15, 45, 50),
      player(16, 4, 16, 40, 30),
    ]
    const ownedIds = [1, 2, 3, 9, 10, 11, 12, 13, 14, 15, 16, 4, 5, 6, 7]
    const result = optimiseSquad({ pool, maxBudget: 1000, ownedIds, allowedTransfers: 5 })
    expect(result.status).toBe('optimal')
    expect(result.squad.some((row) => row.id === 7)).toBe(true)
    expect(result.squad.some((row) => row.id === 8)).toBe(false)
    expect(result.retainedCount).toBe(15)
  })

  it('prefers the cheaper of two score-identical unowned players (feature 1)', () => {
    const pool = [
      player(1, 1, 1, 50, 40),
      player(2, 1, 2, 45, 10),
      // seven defenders: only five fit, and the 12% pair (6 vs 7) competes
      // for the last slot - identical score, different cost
      player(3, 2, 3, 45, 20),
      player(4, 2, 4, 45, 15),
      player(5, 2, 5, 45, 14),
      player(17, 2, 17, 45, 13),
      player(6, 2, 6, 55, 12),
      player(7, 2, 7, 50, 12),
      player(18, 2, 18, 45, 11),
      player(9, 3, 9, 50, 50),
      player(10, 3, 10, 45, 45),
      player(11, 3, 11, 45, 44),
      player(12, 3, 12, 45, 43),
      player(13, 3, 13, 45, 42),
      player(14, 4, 14, 60, 60),
      player(15, 4, 15, 45, 50),
      player(16, 4, 16, 40, 30),
    ]
    const result = optimiseSquad({ pool, maxBudget: 1000 })
    expect(result.status).toBe('optimal')
    expect(result.squad.some((row) => row.id === 7)).toBe(true)
    expect(result.squad.some((row) => row.id === 6)).toBe(false)
  })
})

describe('optimiseSquad on the frozen real snapshot', () => {
  const fullPool = buildPlayerPool(bootstrapGw12.elements)
  const prunedPool = pruneCandidates(fullPool)

  it('finds the same objective on the full and pruned pools', () => {
    const full = optimiseSquad({ pool: fullPool, maxBudget: 1000 })
    const pruned = optimiseSquad({ pool: prunedPool, maxBudget: 1000 })
    expect(full.status).toBe('optimal')
    expect(pruned.status).toBe('optimal')
    expect(full.objective).toBe(pruned.objective)
    // Verified against the live API on 2026-11-30 (solver spike, then
    // corrected when the model gained the FPL rule that the sub-GK bench
    // slot must be a goalkeeper): solver-scaled objective 49629383, i.e.
    // 496.29383 in ownership-percentage units.
    expect(full.objective).toBeCloseTo(496.29383, 3)
    expect(full.squad).toHaveLength(15)
    expect(full.totalCost).toBeLessThanOrEqual(1000)
    expect(validatePicked(full.squad, { maxBudget: 1000 }).errors).toEqual([])
  })

  it('prunes without losing any candidate the optimum could need', () => {
    const prunedIds = new Set(prunedPool.map((player) => player.id))
    const full = optimiseSquad({ pool: fullPool, maxBudget: 1000 })
    for (const row of full.squad) {
      expect(prunedIds.has(row.id)).toBe(true)
    }
  })

  it('optimises transfers against derived selling prices end to end', () => {
    const fixture = manager133766Gw12
    const priceHistoriesById = new Map(
      Object.entries(fixture.priceHistoriesById).map(([id, rows]) => [Number(id), rows]),
    )
    const currentPricesById = new Map(
      Object.entries(fixture.currentPricesById).map(([id, cost]) => [Number(id), cost]),
    )
    const { ownedIds } = reconstructOwnedSquad(fixture.picks, fixture.transfers, fixture.picksGw)
    const sellingPrices = deriveSellingPrices({
      ownedIds,
      transfers: fixture.transfers,
      priceHistoriesById,
      currentPricesById,
      startedEvent: fixture.startedEvent,
      sellOnFee: 0.5,
    })
    const funds = ownedIds.reduce((sum, id) => sum + sellingPrices.get(id), 0)
    const result = optimiseSquad({
      pool: prunedPool,
      maxBudget: funds,
      costById: sellingPrices,
      ownedIds,
      allowedTransfers: 2,
    })
    expect(result.status).toBe('optimal')
    expect(result.retainedCount).toBeGreaterThanOrEqual(13)
    expect(result.totalCost).toBeLessThanOrEqual(funds)
    expect(
      validatePicked(result.squad, { maxBudget: funds, ownedIds, minRetained: 13 }).errors,
    ).toEqual([])
  })
})

describe('validatePicked', () => {
  it('flags constraint violations', () => {
    const { errors } = validatePicked(forcedPool().map((p) => ({ ...p, role: 'starter' })), {
      maxBudget: 100000,
    })
    expect(errors.some((message) => message.includes('11 players'))).toBe(true)
    expect(errors.some((message) => message.includes('goalkeeper'))).toBe(true)
  })

  it('accepts a valid optimiser squad', () => {
    const result = optimiseSquad({ pool: forcedPool(), maxBudget: 1000 })
    expect(validatePicked(result.squad, { maxBudget: 1000 }).errors).toEqual([])
  })
})
