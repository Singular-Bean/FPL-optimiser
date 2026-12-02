import { useMemo, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SquadTable } from '@/components/SquadTable'
import { TransferDiff } from '@/components/TransferDiff'
import { buildSquadDisplayRows, formatPrice, parseOwnershipPercent } from '@/lib/fpl'
import { weightedOwnershipFromRoles } from '@/lib/ownership'
import { buildPlayerPool, optimiseSquad, pruneCandidates } from '@/lib/optimiser'

const DEFAULT_BUDGET = 1000 // £100.0m in tenths
const DEFAULT_TRANSFERS = 2

const IDLE = { status: 'idle' }

/**
 * The two optimiser features, sharing cached bootstrap data:
 *  1. the most-owned squad purchasable for £100.0m;
 *  2. the most-owned squad reachable from the current squad within a
 *     user-specified number of transfers.
 *
 * `currentContext` is null until a manager is loaded; feature 2 needs it.
 */
export function OptimiserPanels({ bootstrapData, currentContext }) {
  const metadata = useBootstrapMaps(bootstrapData)
  const prunedPool = useMemo(() => {
    const pool = buildPlayerPool(bootstrapData?.elements ?? [])
    return pruneCandidates(pool, { ownedIds: currentContext?.ownedIds ?? [] })
  }, [bootstrapData, currentContext?.ownedIds])

  const [feature1, setFeature1] = useState(IDLE)
  const [feature2, setFeature2] = useState(IDLE)
  const [transfersText, setTransfersText] = useState(String(DEFAULT_TRANSFERS))

  const transfersInput = Number.parseInt(transfersText, 10)

  // The solve is synchronous CPU work (~0.3s); yielding via setTimeout lets
  // the "Solving…" state paint first.
  function solve(setState, inputs) {
    setState({ status: 'solving' })
    setTimeout(() => {
      try {
        setState({ status: 'done', result: optimiseSquad(inputs) })
      } catch (error) {
        setState({ status: 'error', message: error.message })
      }
    }, 30)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Squad optimiser</CardTitle>
        <CardDescription>
          Maximises weighted ownership (selected_by_percent with bench-activation
          weights) subject to FPL squad rules. Runs entirely in your browser.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="fresh">
          <TabsList className="mb-4">
            <TabsTrigger value="fresh">Best £100m team</TabsTrigger>
            <TabsTrigger value="transfers">Optimise my transfers</TabsTrigger>
          </TabsList>

          <TabsContent value="fresh" className="space-y-4">
            <Button
              onClick={() => solve(setFeature1, { pool: prunedPool, maxBudget: DEFAULT_BUDGET })}
              disabled={feature1.status === 'solving'}
            >
              {feature1.status === 'solving' ? 'Solving…' : 'Find optimal £100m team'}
            </Button>
            {feature1.status === 'idle' ? (
              <p className="text-muted-foreground py-4 text-sm">
                Run the optimiser to find the most-owned squad costing no more
                than £100.0m.
              </p>
            ) : null}
            {feature1.status === 'error' ? <ErrorState message={feature1.message} /> : null}
            {feature1.status === 'done' && feature1.result.status === 'infeasible' ? (
              <InfeasibleState />
            ) : null}
            {feature1.status === 'done' && feature1.result.status === 'optimal' ? (
              <ResultView
                result={feature1.result}
                metadata={metadata}
                pricesById={metadata.currentPricesById}
                currentScore={null}
                squadTitle="Optimal £100m squad"
              />
            ) : null}
          </TabsContent>

          <TabsContent value="transfers" className="space-y-4">
            {!currentContext ? (
              <p className="text-muted-foreground py-4 text-sm">
                Load a manager ID above to optimise from that current squad.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="available-transfers">Transfers available</Label>
                    <Input
                      id="available-transfers"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      min={1}
                      max={15}
                      value={transfersText}
                      onChange={(event) => setTransfersText(event.target.value)}
                      className="w-24"
                    />
                  </div>
                  <Button
                    onClick={() =>
                      solve(setFeature2, {
                        pool: prunedPool,
                        maxBudget: currentContext.totalFunds,
                        costById: currentContext.sellingPrices,
                        ownedIds: currentContext.ownedIds,
                        allowedTransfers: transfersInput,
                      })
                    }
                    disabled={feature2.status === 'solving' || !Number.isFinite(transfersInput)}
                  >
                    {feature2.status === 'solving' ? 'Solving…' : 'Optimise transfers'}
                  </Button>
                  <p className="text-muted-foreground text-sm">
                    Budget {formatPrice(currentContext.totalFunds)} — estimated selling
                    prices plus bank.
                  </p>
                </div>
                {feature2.status === 'idle' ? (
                  <p className="text-muted-foreground py-4 text-sm">
                    Keeps at least{' '}
                    {15 - (Number.isFinite(transfersInput) ? Math.min(15, Math.max(0, transfersInput)) : 15)}{' '}
                    of the 15 players and maximises ownership within the budget.
                  </p>
                ) : null}
                {feature2.status === 'error' ? <ErrorState message={feature2.message} /> : null}
                {feature2.status === 'done' && feature2.result.status === 'infeasible' ? (
                  <InfeasibleState />
                ) : null}
                {feature2.status === 'done' && feature2.result.status === 'optimal' ? (
                  <Feature2Result
                    result={feature2.result}
                    metadata={metadata}
                    currentContext={currentContext}
                  />
                ) : null}
              </>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}

/** Bootstrap-derived lookup maps, shared by all squad views. */
function useBootstrapMaps(bootstrapData) {
  return useMemo(() => {
    const playersById = new Map()
    const ownershipById = new Map()
    const currentPricesById = new Map()
    for (const element of bootstrapData?.elements ?? []) {
      playersById.set(element.id, element)
      ownershipById.set(element.id, parseOwnershipPercent(element.selected_by_percent) ?? 0)
      currentPricesById.set(element.id, element.now_cost)
    }
    const teamsById = new Map((bootstrapData?.teams ?? []).map((team) => [team.id, team]))
    const positionsById = new Map(
      (bootstrapData?.element_types ?? []).map((position) => [position.id, position]),
    )
    return { playersById, teamsById, positionsById, ownershipById, currentPricesById }
  }, [bootstrapData])
}

function ResultView({ result, metadata, pricesById, currentScore, squadTitle }) {
  // Optimiser rows are keyed by `id`; display and scoring both want the
  // `{element, role}` shape (keying by the wrong property scores zero).
  const members = result.squad.map((row) => ({
    element: row.id,
    role: row.role,
    captain: row.captain,
    viceCaptain: row.viceCaptain,
    cost: row.cost,
  }))
  const rows = buildSquadDisplayRows(members, { ...metadata, pricesById })
  const score = weightedOwnershipFromRoles(members, metadata.ownershipById)
  const delta =
    typeof score === 'number' && typeof currentScore === 'number' ? score - currentScore : null

  return (
    <div className="space-y-4">
      <Alert>
        <AlertTitle>Weighted ownership score: {typeof score === 'number' ? score.toFixed(1) : '—'}</AlertTitle>
        <AlertDescription>
          {delta === null
            ? 'selected_by_percent weighted by bench-activation probabilities.'
            : `That is ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} weighted-ownership points versus the current squad.`}{' '}
          Squad cost {formatPrice(result.totalCost)}. Selling prices are derived
          estimates.
        </AlertDescription>
      </Alert>
      <SquadTable
        title={squadTitle}
        description="Captain and vice-captain are the most-owned starting players."
        rows={rows}
      />
    </div>
  )
}

function Feature2Result({ result, metadata, currentContext }) {
  const pricesById = useMemo(() => {
    const byId = new Map(metadata.currentPricesById)
    for (const [id, price] of currentContext.sellingPrices) {
      if (price !== null) byId.set(id, price)
    }
    return byId
  }, [metadata.currentPricesById, currentContext.sellingPrices])

  const resultIds = new Set(result.squad.map((row) => row.id))
  const outRows = currentContext.ownedRows.filter((row) => !resultIds.has(row.id))
  const inRows = buildSquadDisplayRows(
    result.squad
      .filter((row) => !currentContext.ownedSet.has(row.id))
      .map((row) => ({ element: row.id, role: row.role, cost: row.cost })),
    { ...metadata, pricesById },
  )

  return (
    <div className="space-y-4">
      <ResultView
        result={result}
        metadata={metadata}
        pricesById={pricesById}
        currentScore={currentContext.baselineScore}
        squadTitle="Optimised squad"
      />
      <TransferDiff outRows={outRows} inRows={inRows} />
    </div>
  )
}

function ErrorState({ message }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Optimisation failed</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

function InfeasibleState() {
  return (
    <Alert variant="destructive">
      <AlertTitle>No valid squad exists</AlertTitle>
      <AlertDescription>
        The budget or transfer constraints cannot be satisfied. Check the number
        of transfers available.
      </AlertDescription>
    </Alert>
  )
}
