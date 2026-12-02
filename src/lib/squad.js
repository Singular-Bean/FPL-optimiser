/**
 * Derivations of a manager's owned squad, estimated selling prices, bank and
 * total funds from public FPL API data.
 *
 * The public API never exposes the authenticated squad's selling prices, so
 * they are estimated here. The sell-on rule below was validated against 15/15
 * real selling prices from the manager's own squad (screenshot of the FPL
 * pitch view, 2026-12-01) and reproduces 14/15 recorded transfer payouts
 * exactly (the fifteenth is a gameweek-resolution timing artefact):
 *
 *   sell = min(purchase + floor(max(now − purchase, 0) × sellOnFee), now)
 *
 * Price falls cancel price rises one-for-one before the sell-on fee is
 * applied, so only the purchase price and the current price matter — no
 * price-history trail is needed once the purchase price is known.
 *
 * All prices are integer tenths of a million. Pure functions — no React,
 * no network access.
 */

/**
 * Reconstruct the currently owned squad from published picks plus any
 * transfers made after those picks' deadline (for the upcoming gameweek).
 *
 * Assumes the Free Hit chip is never used (developer decision): free-hit
 * picks would not represent the owned squad, and no detection is attempted.
 *
 * @param {Array<{element: number, position: number}>} picks - picks rows for the snapshot gameweek
 * @param {Array<{event: number, time: string, element_in: number, element_out: number}>} transfers
 * @param {number} picksGw - gameweek the picks belong to
 * @returns {{ownedIds: number[], lateIns: number[], lateOuts: number[]}}
 */
export function reconstructOwnedSquad(picks, transfers, picksGw) {
  if (!Array.isArray(picks) || !Array.isArray(transfers)) {
    return { ownedIds: [], lateIns: [], lateOuts: [] }
  }
  const owned = new Set(picks.map((pick) => pick.element))
  const lateIns = []
  const lateOuts = []
  const afterDeadline = transfers
    .filter((transfer) => transfer.event > picksGw)
    .sort((a, b) => a.event - b.event || (a.time ?? '').localeCompare(b.time ?? ''))
  for (const transfer of afterDeadline) {
    if (owned.delete(transfer.element_out)) lateOuts.push(transfer.element_out)
    if (!owned.has(transfer.element_in)) {
      owned.add(transfer.element_in)
      lateIns.push(transfer.element_in)
    }
  }
  return { ownedIds: [...owned].sort((a, b) => a - b), lateIns, lateOuts }
}

/**
 * Latest unresolved purchase of a player from the transfer ledger.
 * A later sale (element_out) voids the purchase; the earliest purchase after
 * that becomes the current one.
 *
 * @returns {{event: number, cost: number} | null} null when the player was
 *   never bought via transfers (i.e. held since the initial squad).
 */
export function findPurchaseRecord(transfers, playerId) {
  if (!Array.isArray(transfers)) return null
  const ordered = [...transfers].sort(
    (a, b) => a.event - b.event || (a.time ?? '').localeCompare(b.time ?? ''),
  )
  let purchase = null
  for (const transfer of ordered) {
    // Within one swap row the sale logically precedes the purchase, so the
    // out leg is processed first.
    if (transfer.element_out === playerId) purchase = null
    if (transfer.element_in === playerId) {
      purchase = { event: transfer.event, cost: transfer.element_in_cost }
    }
  }
  return purchase
}

/**
 * Estimate a player's current selling price under the FPL sell-on rule:
 * price falls cancel rises one-for-one first, then half of the remaining
 * (net) rise is credited, rounded down, and the result can never exceed the
 * current market price. Validated 15/15 against a real squad's selling
 * prices (see the module header).
 *
 * @param {object} inputs
 * @param {number} inputs.purchasePrice - tenths, at purchase time
 * @param {number} inputs.currentPrice - bootstrap now_cost
 * @param {number} inputs.sellOnFee - game_settings.transfers_sell_on_fee (0.5)
 * @returns {number|null} tenths, or null when inputs are missing
 */
export function estimateSellingPrice({ purchasePrice, currentPrice, sellOnFee }) {
  if (
    !Number.isFinite(purchasePrice) ||
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(sellOnFee)
  ) {
    return null
  }
  const netRise = Math.max(currentPrice - purchasePrice, 0)
  const sell = purchasePrice + Math.floor(netRise * sellOnFee)
  // Falls below the purchase price pass straight through to the sell price
  // (full reduction), so the sell price tracks the market down to zero.
  return Math.max(0, Math.min(sell, currentPrice))
}

/**
 * Estimated selling price for every owned player.
 *
 * `priceHistoriesById` is only consulted for players with no transfer
 * purchase (initial-squad players), to anchor their purchase price at the
 * season-start `value`; transfer-bought players use `element_in_cost`.
 *
 * @returns {Map<number, number|null>} playerId -> tenths, or null where the
 *   price could not be derived (no purchase record and no usable history).
 */
export function deriveSellingPrices({
  ownedIds,
  transfers,
  priceHistoriesById,
  currentPricesById,
  startedEvent,
  sellOnFee,
}) {
  const prices = new Map()
  for (const playerId of ownedIds) {
    const purchase = findPurchaseRecord(transfers, playerId)
    let purchasePrice
    if (purchase && Number.isFinite(purchase.cost)) {
      purchasePrice = purchase.cost
    } else {
      // Initial-squad player: bought at the season (or manager's) start price.
      const startRow = (priceHistoriesById.get(playerId) ?? []).find(
        (row) => row.round === startedEvent,
      )
      if (!startRow || !Number.isFinite(startRow.value)) {
        prices.set(playerId, null)
        continue
      }
      purchasePrice = startRow.value
    }
    prices.set(
      playerId,
      estimateSellingPrice({
        purchasePrice,
        currentPrice: currentPricesById.get(playerId),
        sellOnFee,
      }),
    )
  }
  return prices
}

/**
 * Bank at the last finished gameweek, adjusted for transfers made after it
 * (players sold release their selling price; new purchases cost theirs).
 *
 * @returns {number|null} tenths, or null when the history row is unusable
 */
export function computeBank(lastHistoryRow, transfers) {
  if (!lastHistoryRow || !Number.isFinite(lastHistoryRow.bank)) return null
  const adjustment = (transfers ?? [])
    .filter((transfer) => transfer.event > lastHistoryRow.event)
    .reduce(
      (sum, transfer) => sum + (transfer.element_out_cost ?? 0) - (transfer.element_in_cost ?? 0),
      0,
    )
  return lastHistoryRow.bank + adjustment
}

/**
 * Aggregate squad/funds summary.
 *
 * Total funds = sum of estimated selling prices + bank — the amount the
 * manager could spend in a single squad rebuild, which is the budget the
 * transfer optimiser needs. Note the API's per-gameweek `value` field is NOT
 * bank plus sell value: on the fixture snapshot it tracks bank plus squad
 * market value (Σ now_cost) within a couple of tenths, so it is display-only
 * here and never used to validate the derived prices. The selling-price rule
 * itself is validated against real transfer payouts in squad.test.js.
 *
 * @returns {{bank, squadValue, totalFunds}|{bank, squadValue: null, reason: string}}
 */
export function summariseFunds({ history, transfers, sellingPrices }) {
  const rows = Array.isArray(history) ? history : []
  const lastHistoryRow = rows.length > 0 ? rows[rows.length - 1] : null
  const bank = computeBank(lastHistoryRow, transfers)

  let squadValue = 0
  let complete = sellingPrices.size > 0
  for (const price of sellingPrices.values()) {
    if (price === null) complete = false
    else squadValue += price
  }
  if (!lastHistoryRow || bank === null || !complete) {
    return { bank, squadValue: complete ? squadValue : null, reason: 'incomplete-manager-data' }
  }

  return { bank, squadValue, totalFunds: squadValue + bank }
}
