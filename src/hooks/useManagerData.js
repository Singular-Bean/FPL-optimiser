import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  getElementSummary,
  getEntry,
  getEntryHistory,
  getEntryPicks,
  getEntryTransfers,
} from '@/api/fpl'
import { findPurchaseRecord, reconstructOwnedSquad } from '@/lib/squad'

const MANAGER_STALE_TIME = 5 * 60 * 1000

/**
 * Composes every public query needed to describe one manager's squad:
 * profile, gameweek history (bank), transfer ledger, published picks for the
 * latest started gameweek, and season-start price histories for players held
 * since before the first transfer (needed to anchor their purchase price).
 *
 * `picksGw` comes from bootstrap (the latest gameweek whose deadline has
 * passed) so no probing requests are made for unpublished picks.
 */
export function useManagerData(managerId, picksGw) {
  const id = Number.parseInt(managerId, 10)
  const enabled = Number.isFinite(id) && id > 0

  const entry = useQuery({
    queryKey: ['fpl', 'entry', id],
    queryFn: ({ signal }) => getEntry(id, { signal }),
    enabled,
    staleTime: MANAGER_STALE_TIME,
  })
  const history = useQuery({
    queryKey: ['fpl', 'entry-history', id],
    queryFn: ({ signal }) => getEntryHistory(id, { signal }),
    enabled,
    staleTime: MANAGER_STALE_TIME,
  })
  const transfers = useQuery({
    queryKey: ['fpl', 'transfers', id],
    queryFn: ({ signal }) => getEntryTransfers(id, { signal }),
    enabled,
    staleTime: MANAGER_STALE_TIME,
  })
  const picks = useQuery({
    queryKey: ['fpl', 'picks', id, picksGw],
    queryFn: ({ signal }) => getEntryPicks(id, picksGw, { signal }),
    enabled: enabled && Number.isFinite(picksGw),
    staleTime: MANAGER_STALE_TIME,
    // A missing picks document (e.g. a manager who joined mid-season) is an
    // expected state, not a network fault worth retrying.
    retry: false,
  })

  // Owned squad = published picks plus transfers made after that deadline.
  const ownedIds = useMemo(() => {
    if (!picks.data?.picks || !transfers.data || !Number.isFinite(picksGw)) return []
    return reconstructOwnedSquad(picks.data.picks, transfers.data, picksGw).ownedIds
  }, [picks.data, transfers.data, picksGw])

  // The sell-on rule needs only purchase price + current price, so player
  // price histories are fetched solely for players with no transfer purchase
  // (initial-squad players), whose purchase price comes from the
  // season-start `value` row.
  const summaryIds = useMemo(() => {
    if (!transfers.data) return []
    return ownedIds.filter((playerId) => {
      const purchase = findPurchaseRecord(transfers.data, playerId)
      return !purchase || !Number.isFinite(purchase.cost)
    })
  }, [ownedIds, transfers.data])

  const summaries = useQueries({
    queries: summaryIds.map((playerId) => ({
      queryKey: ['fpl', 'element-summary', playerId],
      queryFn: ({ signal }) => getElementSummary(playerId, { signal }),
      staleTime: MANAGER_STALE_TIME,
    })),
  })

  const priceHistoriesById = useMemo(() => {
    const byId = new Map()
    summaries.forEach((query, index) => {
      const playerId = summaryIds[index]
      const rows = query.data?.history
      if (Array.isArray(rows)) byId.set(playerId, rows)
    })
    return byId
    // summaryIds is the stable input summaries are ordered by.
  }, [summaries, summaryIds])

  return {
    entry,
    history,
    transfers,
    picks,
    ownedIds,
    priceHistoriesById,
    summariesPending: summaries.some((query) => query.isPending),
    summariesError: summaries.find((query) => query.isError)?.error ?? null,
  }
}
