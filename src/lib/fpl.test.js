import { describe, expect, it } from 'vitest'
import {
  findCurrentAndNextGameweek,
  formatDeadline,
  priceToMillions,
} from './fpl'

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
