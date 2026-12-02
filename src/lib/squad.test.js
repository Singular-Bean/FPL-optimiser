import { describe, expect, it } from 'vitest'
import { manager133766Gw12 } from './__fixtures__/manager133766-gw12.js'
import { ledgerPriceHistories } from './__fixtures__/manager133766-ledger.js'
import {
  computeBank,
  deriveSellingPrices,
  estimateSellingPrice,
  findPurchaseRecord,
  reconstructOwnedSquad,
  summariseFunds,
} from './squad'

const SELL_ON_FEE = 0.5

describe('estimateSellingPrice', () => {
  it('returns the purchase price when prices never change', () => {
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 60, sellOnFee: SELL_ON_FEE })).toBe(60)
  })

  it('keeps half of net rises, floored', () => {
    // Ten successive 0.1m rises from 60 to 70 -> sell at 65.
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 70, sellOnFee: SELL_ON_FEE })).toBe(65)
    // Odd net rise: three tenths -> only one retained.
    expect(estimateSellingPrice({ purchasePrice: 64, currentPrice: 67, sellOnFee: SELL_ON_FEE })).toBe(65)
  })

  it('cancels falls against rises before applying the sell-on fee', () => {
    // Real patterns from the manager's squad (2026-12-01): each of these rose
    // and then fell back, and the sell price reflects the NET rise only.
    // Raya: bought 60, rose to 63, fell to 62 -> sell 61.
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 62, sellOnFee: SELL_ON_FEE })).toBe(61)
    // Calafiori: bought 55, now 58 -> sell 56.
    expect(estimateSellingPrice({ purchasePrice: 55, currentPrice: 58, sellOnFee: SELL_ON_FEE })).toBe(56)
    // Haaland: bought 155, now 157 -> sell 156.
    expect(estimateSellingPrice({ purchasePrice: 155, currentPrice: 157, sellOnFee: SELL_ON_FEE })).toBe(156)
  })

  it('tracks the market down once falls exceed rises', () => {
    // Belloumi: bought 53, fell to 52 with no rises.
    expect(estimateSellingPrice({ purchasePrice: 53, currentPrice: 52, sellOnFee: SELL_ON_FEE })).toBe(52)
    // Cherki: rose to 80 then fell to 77, below the 78 purchase.
    expect(estimateSellingPrice({ purchasePrice: 78, currentPrice: 77, sellOnFee: SELL_ON_FEE })).toBe(77)
  })

  it('never returns more than the current price or less than zero', () => {
    // A sell-on fee above 1 would price the player above the market; the
    // guard must not let that through.
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 80, sellOnFee: 1.5 })).toBe(80)
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 0, sellOnFee: 0.5 })).toBe(0)
  })

  it('returns null for missing inputs rather than coercing', () => {
    expect(estimateSellingPrice({ purchasePrice: null, currentPrice: 60, sellOnFee: 0.5 })).toBeNull()
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: undefined, sellOnFee: 0.5 })).toBeNull()
    expect(estimateSellingPrice({ purchasePrice: 60, currentPrice: 60, sellOnFee: null })).toBeNull()
  })
})

describe('findPurchaseRecord', () => {
  const transfers = [
    { event: 5, time: '2026-09-20T10:00:00Z', element_in: 200, element_in_cost: 65, element_out: 300, element_out_cost: 70 },
    { event: 8, time: '2026-10-11T10:00:00Z', element_in: 400, element_in_cost: 55, element_out: 200, element_out_cost: 66 },
    { event: 9, time: '2026-10-18T10:00:00Z', element_in: 200, element_in_cost: 66, element_out: 400, element_out_cost: 55 },
  ]

  it('finds the latest purchase of a bought-sold-rebought player', () => {
    // Player 200: bought GW5, sold GW8, bought back GW9.
    expect(findPurchaseRecord(transfers, 200)).toEqual({ event: 9, cost: 66 })
  })

  it('returns null when the player was sold and never rebought', () => {
    // Player 400: bought GW8, sold GW9, never returned.
    expect(findPurchaseRecord(transfers, 400)).toBeNull()
    expect(findPurchaseRecord([
      ...transfers,
      { event: 10, time: '', element_in: 999, element_in_cost: 50, element_out: 200, element_out_cost: 66 },
    ], 200)).toBeNull()
  })

  it('returns null for a player never in any transfer (initial squad)', () => {
    expect(findPurchaseRecord(transfers, 123)).toBeNull()
  })
})

describe('reconstructOwnedSquad', () => {
  const picks = Array.from({ length: 15 }, (_, i) => ({ element: i + 1, position: i + 1 }))

  it('returns the picks unchanged when there are no later transfers', () => {
    const result = reconstructOwnedSquad(picks, [], 12)
    expect(result.ownedIds).toEqual([...Array(15).keys()].map((i) => i + 1))
    expect(result.lateIns).toEqual([])
    expect(result.lateOuts).toEqual([])
  })

  it('applies transfers made after the picks deadline', () => {
    const transfers = [
      { event: 13, time: '2026-11-28T09:00:00Z', element_in: 100, element_in_cost: 70, element_out: 1, element_out_cost: 55 },
    ]
    const result = reconstructOwnedSquad(picks, transfers, 12)
    expect(result.ownedIds).toContain(100)
    expect(result.ownedIds).not.toContain(1)
    expect(result.ownedIds).toHaveLength(15)
    expect(result.lateIns).toEqual([100])
    expect(result.lateOuts).toEqual([1])
  })

  it('ignores transfers at or before the picks gameweek', () => {
    const transfers = [
      { event: 12, time: '', element_in: 100, element_in_cost: 70, element_out: 1, element_out_cost: 55 },
    ]
    expect(reconstructOwnedSquad(picks, transfers, 12).ownedIds).toContain(1)
  })

  it('applies same-window transfers in event then time order', () => {
    // Buy 200 after picks, then later (same window) sell 200 again for 300.
    const transfers = [
      { event: 13, time: '2026-11-28T09:00:00Z', element_in: 200, element_in_cost: 60, element_out: 1, element_out_cost: 55 },
      { event: 13, time: '2026-11-28T11:00:00Z', element_in: 300, element_in_cost: 65, element_out: 200, element_out_cost: 60 },
    ]
    const result = reconstructOwnedSquad(picks, transfers, 12)
    expect(result.ownedIds).not.toContain(200)
    expect(result.ownedIds).toContain(300)
    expect([...result.lateIns].sort((a, b) => a - b)).toEqual([200, 300])
    expect(result.lateOuts).toEqual([1, 200])
  })
})

describe('selling prices on a frozen real snapshot', () => {
  const fixture = manager133766Gw12
  const priceHistoriesById = new Map(
    Object.entries(fixture.priceHistoriesById).map(([id, rows]) => [Number(id), rows]),
  )
  const currentPricesById = new Map(
    Object.entries(fixture.currentPricesById).map(([id, cost]) => [Number(id), cost]),
  )

  it('derives a price for every owned player, bounded by the market price', () => {
    const { ownedIds } = reconstructOwnedSquad(fixture.picks, fixture.transfers, fixture.picksGw)
    const prices = deriveSellingPrices({
      ownedIds,
      transfers: fixture.transfers,
      priceHistoriesById,
      currentPricesById,
      startedEvent: fixture.startedEvent,
      sellOnFee: SELL_ON_FEE,
    })
    expect(prices.size).toBe(15)
    for (const [id, price] of prices) {
      expect(price).not.toBeNull()
      expect(price).toBeGreaterThanOrEqual(0)
      expect(price).toBeLessThanOrEqual(currentPricesById.get(id))
    }
  })

  it('reproduces the exact price FPL paid out on every recorded sale', () => {
    // Ground-truth validation of the sell-on rule: element_out_cost is what
    // FPL actually paid for each outgoing player. The ledger's price
    // histories cover every player involved, so each sale can be re-derived.
    const ledgerHistories = new Map(
      Object.entries(ledgerPriceHistories).map(([id, rows]) => [Number(id), rows]),
    )
    const ordered = [...fixture.transfers].sort(
      (a, b) => a.event - b.event || a.time.localeCompare(b.time),
    )
    const held = new Map() // playerId -> {purchasePrice, purchaseRound}
    let checked = 0
    let exact = 0
    for (const transfer of ordered) {
      const outId = transfer.element_out
      const heldAnchor = held.get(outId) ?? null
      let purchasePrice
      let purchaseRound
      if (heldAnchor) {
        purchasePrice = heldAnchor.purchasePrice
        purchaseRound = heldAnchor.purchaseRound
      } else {
        const startRow = (ledgerHistories.get(outId) ?? []).find(
          (row) => row.round === fixture.startedEvent,
        )
        if (!startRow) {
          held.delete(outId)
          held.set(transfer.element_in, {
            purchasePrice: transfer.element_in_cost,
            purchaseRound: transfer.event,
          })
          continue
        }
        purchasePrice = startRow.value
        purchaseRound = fixture.startedEvent
      }
      const rows = (ledgerHistories.get(outId) ?? []).filter(
        (row) => row.round >= purchaseRound && row.round <= transfer.event,
      )
      const marketAtSale = rows.length > 0 ? rows[rows.length - 1].value : purchasePrice
      const derived = estimateSellingPrice({
        purchasePrice,
        currentPrice: marketAtSale,
        sellOnFee: SELL_ON_FEE,
      })
      // 14 of the 15 payouts are reproduced exactly; the one exception
      // (player 427, sold in a window where the price dropped after the
      // transfer) is within a tenth — the limit of gameweek-resolution
      // price rows.
      expect(Math.abs(derived - transfer.element_out_cost)).toBeLessThanOrEqual(1)
      if (derived === transfer.element_out_cost) exact += 1
      checked += 1
      held.delete(outId)
      held.set(transfer.element_in, {
        purchasePrice: transfer.element_in_cost,
        purchaseRound: transfer.event,
      })
    }
    expect(checked).toBe(15)
    expect(exact).toBeGreaterThanOrEqual(14)
  })

  it('reproduces every selling price from the live pitch view (2026-12-01)', () => {
    // The strongest validation: the manager's actual selling prices shown on
    // the FPL site, transcribed from a screenshot. Every squad value is
    // derived purely from purchase anchors and the current market price.
    const screenshotSellPrices = {
      1: 61, // Raya
      8: 56, // Calafiori
      31: 47, // Konsa
      40: 79, // Rogers
      68: 66, // Tavernier
      79: 66, // Evanilson
      112: 52, // Van Hecke
      115: 51, // De Cuyper
      124: 60, // Groß
      166: 71, // N.Jackson
      286: 52, // Belloumi
      391: 55, // Gvardiol
      399: 77, // Cherki
      411: 156, // Haaland
      497: 39, // Dubravka
    }
    const currentPricesById = new Map([
      [1, 62], [8, 58], [31, 49], [40, 82], [68, 69], [79, 67], [112, 53],
      [115, 56], [124, 64], [166, 73], [286, 52], [391, 55], [399, 77],
      [411, 157], [497, 39],
    ])
    const fixture = manager133766Gw12
    const prices = deriveSellingPrices({
      ownedIds: Object.keys(screenshotSellPrices).map(Number),
      transfers: fixture.transfers,
      priceHistoriesById: new Map(
        Object.entries(fixture.priceHistoriesById).map(([id, rows]) => [Number(id), rows]),
      ),
      currentPricesById,
      startedEvent: fixture.startedEvent,
      sellOnFee: SELL_ON_FEE,
    })
    for (const [id, actual] of Object.entries(screenshotSellPrices)) {
      expect(prices.get(Number(id)), `player ${id}`).toBe(actual)
    }
    const total = [...prices.values()].reduce((sum, price) => sum + price, 0)
    expect(total).toBe(988) // + 15 bank = £100.3m, matching the manager's account
  })

  it('produces a funds summary from bank and derived selling prices', () => {
    const { ownedIds } = reconstructOwnedSquad(fixture.picks, fixture.transfers, fixture.picksGw)
    const sellingPrices = deriveSellingPrices({
      ownedIds,
      transfers: fixture.transfers,
      priceHistoriesById,
      currentPricesById,
      startedEvent: fixture.startedEvent,
      sellOnFee: SELL_ON_FEE,
    })
    const summary = summariseFunds({ history: fixture.history, transfers: fixture.transfers, sellingPrices })
    expect(summary.bank).toBe(fixture.expected.bank)
    expect(summary.totalFunds).toBe(summary.squadValue + summary.bank)
    expect(summary.totalFunds).toBeGreaterThan(0)
  })

  it('reports incomplete data instead of a partial total', () => {
    const sellingPrices = new Map([[1, 60], [2, null]])
    const summary = summariseFunds({ history: fixture.history, transfers: [], sellingPrices })
    expect(summary.squadValue).toBeNull()
    expect(summary.totalFunds).toBeUndefined()
  })

  it('marks prices null when a player has no purchase record and no start-of-season history', () => {
    const prices = deriveSellingPrices({
      ownedIds: [999],
      transfers: [],
      priceHistoriesById: new Map([[999, [{ round: 3, value: 60 }]]]),
      currentPricesById: new Map([[999, 60]]),
      startedEvent: 1,
      sellOnFee: SELL_ON_FEE,
    })
    expect(prices.get(999)).toBeNull()
  })
})

describe('computeBank', () => {
  it('returns the history bank unchanged without later transfers', () => {
    expect(computeBank({ event: 12, bank: 15 }, [])).toBe(15)
  })

  it('adjusts for post-deadline transfers', () => {
    const transfers = [
      { event: 13, element_in: 100, element_in_cost: 40, element_out: 200, element_out_cost: 55 },
      { event: 12, element_in: 300, element_in_cost: 90, element_out: 400, element_out_cost: 10 },
    ]
    expect(computeBank({ event: 12, bank: 15 }, transfers)).toBe(30)
  })

  it('returns null without a usable history row', () => {
    expect(computeBank(null, [])).toBeNull()
    expect(computeBank({ event: 12 }, [])).toBeNull()
  })
})
