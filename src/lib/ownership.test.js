import { describe, expect, it } from 'vitest'
import { parseOwnershipPercent } from './fpl'
import { optimiseArrangement, weightedOwnershipFromRoles } from './ownership'

describe('parseOwnershipPercent', () => {
  it('parses API strings', () => {
    expect(parseOwnershipPercent('75.6')).toBe(75.6)
    expect(parseOwnershipPercent('0.0')).toBe(0)
  })

  it('returns null for missing or unparseable values', () => {
    expect(parseOwnershipPercent(null)).toBeNull()
    expect(parseOwnershipPercent('')).toBeNull()
    expect(parseOwnershipPercent('n/a')).toBeNull()
  })
})

describe('weightedOwnershipFromRoles', () => {
  const ownershipById = new Map([
    [1, 50],
    [2, 20],
  ])

  it('scores the solved role assignment directly', () => {
    const rows = [
      { element: 1, role: 'starter' },
      { element: 2, role: 'sub3' },
    ]
    expect(weightedOwnershipFromRoles(rows, ownershipById)).toBeCloseTo(50 + 20 * 0.0925, 6)
  })

  it('returns null for unknown roles or empty input', () => {
    expect(weightedOwnershipFromRoles([], ownershipById)).toBeNull()
    expect(weightedOwnershipFromRoles([{ element: 1, role: 'bench' }], ownershipById)).toBeNull()
  })
})

describe('optimiseArrangement', () => {
  const players = [
    { element: 1, position: 1 }, // Raya-type GK, 42.6
    { element: 2, position: 1 }, // weak GK, 5.0
    { element: 3, position: 2 },
    { element: 4, position: 2 },
    { element: 5, position: 2 },
    { element: 6, position: 2 },
    { element: 7, position: 2 },
    { element: 8, position: 3 },
    { element: 9, position: 3 },
    { element: 10, position: 3 },
    { element: 11, position: 3 },
    { element: 12, position: 3 },
    { element: 13, position: 4 },
    { element: 14, position: 4 },
    { element: 15, position: 4 },
  ]
  const ownershipById = new Map([
    [1, 42.6],
    [2, 5.0],
    [3, 30],
    [4, 25],
    [5, 20],
    [6, 10],
    [7, 8],
    [8, 50],
    [9, 40],
    [10, 30],
    [11, 20],
    [12, 10],
    [13, 60],
    [14, 30],
    [15, 5],
  ])
  const roleOf = (rows, element) => rows.find((row) => row.element === element)?.role

  it('starts the most-owned players, including a high-ownership "bench" player', () => {
    // The scenario from the manager's squad: a player sitting in the
    // published bench slots (e.g. after an auto-substitution) who has more
    // ownership than a starting player must be restored to the XI.
    const rows = optimiseArrangement(players, ownershipById)
    // The three lowest-ownership outfielders (8%, 10%, 5%) are benched; the
    // tied 10% pair (6 and 12) makes several formations equally optimal, so
    // only the bench composition and ordering are asserted.
    const outfieldBench = rows
      .filter((row) => row.role !== 'starter' && row.role !== 'subGk')
      .map((row) => row.element)
    expect(outfieldBench).toHaveLength(3)
    expect(outfieldBench).toContain(7)
    expect(outfieldBench).toContain(15)
    expect(outfieldBench.some((id) => id === 6 || id === 12)).toBe(true)
    // Bench order pairs ownership with bench weight: the 10% player on sub 1,
    // the 8% on sub 2, the 5% on sub 3.
    expect(roleOf(rows, 7)).toBe('sub2')
    expect(roleOf(rows, 15)).toBe('sub3')
    expect(ownershipById.get(rows.find((row) => row.role === 'sub1')?.element)).toBe(10)
    // All outfielders worth 20% or more start.
    for (const id of [3, 4, 5, 8, 9, 10, 11, 13, 14]) {
      expect(roleOf(rows, id)).toBe('starter')
    }
    expect(weightedOwnershipFromRoles(rows, ownershipById)).toBeCloseTo(367.735, 3)
  })

  it('starts the better goalkeeper and orders the bench by ownership', () => {
    const rows = optimiseArrangement(players, ownershipById)
    expect(roleOf(rows, 1)).toBe('starter')
    expect(roleOf(rows, 2)).toBe('subGk')
    const sub1 = rows.find((row) => row.role === 'sub1')?.element
    const sub3 = rows.find((row) => row.role === 'sub3')?.element
    expect(sub1).toBe(6) // 10% outranks the other bench players
    expect(sub3).toBe(15) // 5% takes the lowest-weighted slot
  })

  it('captains the most-owned starter', () => {
    const rows = optimiseArrangement(players, ownershipById)
    expect(rows.find((row) => row.captain)?.element).toBe(13)
    expect(rows.find((row) => row.viceCaptain)?.element).toBe(8)
  })

  it('achieves a higher score than the literal picks layout would', () => {
    // Simulated distorted picks: the 60% forward (13) stuck on the bench
    // behind a 10% starter.
    const distorted = [
      ...players.filter((p) => p.element !== 13 && p.element !== 10).map((p) => ({ ...p, role: 'starter' })),
      { element: 10, role: 'sub3' },
      { element: 13, role: 'sub1' },
    ]
    const distortedScore = weightedOwnershipFromRoles(distorted, ownershipById)
    const rows = optimiseArrangement(players, ownershipById)
    const bestScore = weightedOwnershipFromRoles(rows, ownershipById)
    expect(bestScore).toBeGreaterThan(distortedScore)
  })

  it('returns null for an invalid positional composition', () => {
    expect(optimiseArrangement(players.slice(0, 14), ownershipById)).toBeNull()
    expect(optimiseArrangement([], ownershipById)).toBeNull()
  })
})
