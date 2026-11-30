import { describe, expect, it } from 'vitest'
import {
  buildPlayerRows,
  findCurrentAndNextGameweek,
  formatDeadline,
  priceToMillions,
} from './fpl'

const sampleBootstrap = {
  teams: [
    { id: 1, short_name: 'ARS' },
    { id: 2, short_name: 'MCI' },
  ],
  element_types: [
    { id: 1, singular_name_short: 'GKP' },
    { id: 3, singular_name_short: 'MID' },
  ],
  elements: [
    { id: 414, web_name: 'Haaland', team: 2, element_type: 3, now_cost: 150, total_points: 120 },
    { id: 201, web_name: 'Saka', team: 1, element_type: 3, now_cost: 105, total_points: 90 },
    { id: 1, web_name: 'Pickford', team: 17, element_type: 1, now_cost: 55, total_points: 80 },
    // Player whose team/position are absent from the metadata, with a missing price.
    { id: 3, web_name: 'Mystery', team: 999, element_type: 99, now_cost: null, total_points: 100 },
  ],
}

describe('priceToMillions', () => {
  it('converts tenths of a million to millions', () => {
    expect(priceToMillions(75)).toBe(7.5)
    expect(priceToMillions(150)).toBe(15)
  })

  it('returns null for missing or non-numeric prices', () => {
    expect(priceToMillions(null)).toBeNull()
    expect(priceToMillions(undefined)).toBeNull()
    expect(priceToMillions('75')).toBeNull()
  })
})

describe('buildPlayerRows', () => {
  it('joins players with team and position names, sorted by points descending', () => {
    const rows = buildPlayerRows(sampleBootstrap)

    expect(rows.map((row) => row.webName)).toEqual([
      'Haaland',
      'Mystery',
      'Saka',
      'Pickford',
    ])
    expect(rows[0]).toEqual({
      id: 414,
      webName: 'Haaland',
      teamName: 'MCI',
      position: 'MID',
      nowCost: 150,
      totalPoints: 120,
    })
  })

  it('labels missing team, position and price rather than inventing values', () => {
    const rows = buildPlayerRows(sampleBootstrap)
    const mystery = rows.find((row) => row.webName === 'Mystery')

    expect(mystery.teamName).toBe('Unknown')
    expect(mystery.position).toBe('Unknown')
    expect(mystery.nowCost).toBeNull()
  })

  it('returns an empty array for absent or malformed bootstrap data', () => {
    expect(buildPlayerRows(null)).toEqual([])
    expect(buildPlayerRows({})).toEqual([])
  })
})

describe('findCurrentAndNextGameweek', () => {
  const events = [
    { id: 13, name: 'Gameweek 13', is_current: false, is_next: false },
    { id: 14, name: 'Gameweek 14', is_current: true, is_next: false },
    { id: 15, name: 'Gameweek 15', is_current: false, is_next: true },
  ]

  it('picks the flagged current and next gameweeks', () => {
    expect(findCurrentAndNextGameweek(events)).toEqual({
      current: events[1],
      next: events[2],
    })
  })

  it('returns nulls when nothing is flagged or input is missing', () => {
    expect(findCurrentAndNextGameweek([{ id: 1 }])).toEqual({
      current: null,
      next: null,
    })
    expect(findCurrentAndNextGameweek(undefined)).toEqual({
      current: null,
      next: null,
    })
  })
})

describe('formatDeadline', () => {
  it('formats a UTC deadline as UK time with an explicit zone label', () => {
    // 3 January 2026, 11:00 UTC = 11:00 GMT in winter.
    expect(formatDeadline('2026-01-03T11:00:00Z')).toBe('Sat 3 Jan, 11:00 GMT')
  })

  it('reflects British summer time', () => {
    // 15 August 2026, 10:30 UTC = 11:30 BST in summer.
    expect(formatDeadline('2026-08-15T10:30:00Z')).toBe('Sat 15 Aug, 11:30 BST')
  })

  it('returns null for missing or invalid input', () => {
    expect(formatDeadline(null)).toBeNull()
    expect(formatDeadline('not-a-date')).toBeNull()
  })
})
