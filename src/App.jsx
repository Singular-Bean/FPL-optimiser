import { useMemo } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ManagerPanel } from '@/components/ManagerPanel'
import { OptimiserPanels } from '@/components/OptimiserPanels'
import { SquadTable } from '@/components/SquadTable'
import { useBootstrapStatic } from '@/hooks/useBootstrapStatic'
import { useManagerData } from '@/hooks/useManagerData'
import { useManagerId } from '@/hooks/useManagerId'
import {
  buildPlayerRows,
  buildSquadDisplayRows,
  findCurrentAndNextGameweek,
  findLatestStartedGameweek,
  formatDeadline,
  formatPrice,
  parseOwnershipPercent,
} from '@/lib/fpl'
import { optimiseArrangement, weightedOwnershipFromRoles } from '@/lib/ownership'
import { deriveSellingPrices, reconstructOwnedSquad, summariseFunds } from '@/lib/squad'

// Smoke-test page: a bounded slice of the player list, not the full dataset.
const PLAYER_ROW_LIMIT = 20

function GameweekCard({ events }) {
  const { current, next } = findCurrentAndNextGameweek(events)

  if (!current && !next) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Gameweeks</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-sm">
            No current or upcoming gameweek is published.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Gameweeks</CardTitle>
        <CardDescription>Current and next gameweek, from bootstrap-static</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {current ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{current.name}</Badge>
            <span className="text-muted-foreground">
              {current.finished ? 'Finished' : 'In progress'}
            </span>
          </div>
        ) : (
          <p className="text-muted-foreground">No gameweek is currently in progress.</p>
        )}
        {next && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{next.name}</Badge>
            <span className="text-muted-foreground">
              Deadline {formatDeadline(next.deadline_time) ?? 'not yet announced'}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function PlayersTable({ players }) {
  const visiblePlayers = players.slice(0, PLAYER_ROW_LIMIT)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Players</CardTitle>
        <CardDescription>
          Top {visiblePlayers.length} of {players.length} by total points this season
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Player</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Position</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Points</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiblePlayers.map((player) => (
                <TableRow key={player.id}>
                  <TableCell className="font-medium">{player.webName}</TableCell>
                  <TableCell>{player.teamName}</TableCell>
                  <TableCell>{player.position}</TableCell>
                  <TableCell className="text-right">{formatPrice(player.nowCost)}</TableCell>
                  <TableCell className="text-right">{player.totalPoints ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}

function ManagerSummaryCard({ manager }) {
  const { entry, picks, summariesPending, summariesError } = manager
  const funds = manager.funds

  if (entry.isPending) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-8 text-center text-sm">
          Loading manager…
        </CardContent>
      </Card>
    )
  }
  if (entry.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load manager {manager.managerId}</AlertTitle>
        <AlertDescription>
          {entry.error.message.includes('404')
            ? 'No manager exists with that ID.'
            : entry.error.message}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{entry.data.name}</CardTitle>
        <CardDescription>
          Manager ID {entry.data.id} · overall rank{' '}
          {entry.data.summary_overall_rank?.toLocaleString('en-GB') ?? '—'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex flex-wrap gap-x-8 gap-y-1">
          <span>
            <span className="text-muted-foreground">Bank: </span>
            {formatPrice(funds?.bank)}
          </span>
          <span>
            <span className="text-muted-foreground">Squad value (est.): </span>
            {formatPrice(funds?.squadValue)}
          </span>
          <span>
            <span className="text-muted-foreground">Total funds: </span>
            {formatPrice(funds?.totalFunds)}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          Selling prices are estimated from the public transfer ledger and player
          price history — not values from your FPL account.
        </p>
        {manager.lateIns.length > 0 || manager.lateOuts.length > 0 ? (
          <p className="text-muted-foreground text-xs">
            {manager.lateIns.length} transfer(s) in and {manager.lateOuts.length} out
            since the published picks — the squad and scores already include them.
          </p>
        ) : null}
        {picks.isError ? (
          <p className="text-destructive text-xs">
            Squad picks for this gameweek are not available (manager may have
            joined after it started).
          </p>
        ) : null}
        {summariesPending ? (
          <p className="text-muted-foreground text-xs">Loading player price histories…</p>
        ) : null}
        {summariesError ? (
          <p className="text-destructive text-xs">
            A player price history failed to load; derived prices may be
            incomplete: {summariesError.message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

export default function App() {
  const bootstrap = useBootstrapStatic()
  const [managerId, setManagerId] = useManagerId()

  const picksGw = useMemo(
    () => findLatestStartedGameweek(bootstrap.data?.events),
    [bootstrap.data],
  )
  const manager = useManagerData(managerId, picksGw)

  const metadata = useMemo(() => {
    const playersById = new Map()
    const ownershipById = new Map()
    const currentPricesById = new Map()
    for (const element of bootstrap.data?.elements ?? []) {
      playersById.set(element.id, element)
      ownershipById.set(element.id, parseOwnershipPercent(element.selected_by_percent) ?? 0)
      currentPricesById.set(element.id, element.now_cost)
    }
    const teamsById = new Map((bootstrap.data?.teams ?? []).map((team) => [team.id, team]))
    const positionsById = new Map(
      (bootstrap.data?.element_types ?? []).map((position) => [position.id, position]),
    )
    return { playersById, teamsById, positionsById, ownershipById, currentPricesById }
  }, [bootstrap.data])

  // Everything derived from a loaded manager: owned squad, estimated selling
  // prices, funds and the baseline weighted-ownership score.
  const currentContext = useMemo(() => {
    if (!manager.entry.data?.id || !manager.history.data || !manager.transfers.data) {
      return null
    }
    if (!manager.picks.data?.picks || manager.ownedIds.length === 0) return null
    if (manager.summariesPending) return null

    const sellOnFee = bootstrap.data?.game_settings?.transfers_sell_on_fee ?? 0.5
    const { ownedIds, lateIns, lateOuts } = reconstructOwnedSquad(
      manager.picks.data.picks,
      manager.transfers.data,
      picksGw,
    )
    const sellingPrices = deriveSellingPrices({
      ownedIds,
      transfers: manager.transfers.data,
      priceHistoriesById: manager.priceHistoriesById,
      currentPricesById: metadata.currentPricesById,
      startedEvent: manager.entry.data.started_event ?? 1,
      sellOnFee,
    })
    const funds = summariseFunds({
      history: manager.history.data.current,
      transfers: manager.transfers.data,
      sellingPrices,
    })
    if (funds.totalFunds === undefined) return null

    // Baseline = the best arrangement of the owned players, not the literal
    // published picks: auto-substitutions and manual bench order can leave
    // high-ownership players out of the XI, which would understate the
    // squad and make the optimiser comparison unfair.
    const arrangement = optimiseArrangement(
      ownedIds.map((id) => ({ element: id, position: metadata.playersById.get(id)?.element_type })),
      metadata.ownershipById,
    )
    if (!arrangement) return null

    const ownedRows = buildSquadDisplayRows(arrangement, {
      ...metadata,
      pricesById: (() => {
        const byId = new Map(metadata.currentPricesById)
        for (const [id, price] of sellingPrices) {
          if (price !== null) byId.set(id, price)
        }
        return byId
      })(),
    })
    return {
      ownedIds,
      ownedSet: new Set(ownedIds),
      sellingPrices,
      funds,
      totalFunds: funds.totalFunds,
      baselineScore: weightedOwnershipFromRoles(arrangement, metadata.ownershipById),
      ownedRows,
      lateIns,
      lateOuts,
    }
  }, [manager.entry.data, manager.history.data, manager.transfers.data, manager.picks.data, manager.ownedIds, manager.priceHistoriesById, manager.summariesPending, metadata, picksGw, bootstrap.data])

  const managerWithFunds = {
    ...manager,
    managerId,
    funds: currentContext?.funds ?? null,
    lateIns: currentContext?.lateIns ?? [],
    lateOuts: currentContext?.lateOuts ?? [],
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">FPL Data Explorer</h1>
        <p className="text-muted-foreground text-sm">
          Fantasy Premier League data from the public API
        </p>
      </header>

      {bootstrap.isPending ? (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            Loading FPL data…
          </CardContent>
        </Card>
      ) : bootstrap.isError ? (
        <Card>
          <CardHeader>
            <CardTitle>Could not load FPL data</CardTitle>
            <CardDescription>{bootstrap.error.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => bootstrap.refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <GameweekCard events={bootstrap.data.events} />

          <ManagerPanel managerId={managerId} onLoad={setManagerId} />
          {managerId ? <ManagerSummaryCard manager={managerWithFunds} /> : null}
          {currentContext ? (
            <SquadTable
              title="Current squad"
              description={`Owned players at gameweek ${picksGw}, in the ownership-maximising arrangement (XI and bench order). Prices are estimated selling values.`}
              rows={currentContext.ownedRows}
            />
          ) : null}

          {bootstrap.data ? (
            <OptimiserPanels bootstrapData={bootstrap.data} currentContext={currentContext} />
          ) : null}

          <PlayersTable players={buildPlayerRows(bootstrap.data)} />
        </>
      )}
    </div>
  )
}
