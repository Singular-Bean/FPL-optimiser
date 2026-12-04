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
import { assessTransferDecision } from '@/lib/transferDecision'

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
  function solve(setState, compute) {
    setState({ status: 'solving' })
    setTimeout(() => {
      try {
        setState({ status: 'done', payload: compute() })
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
              onClick={() =>
                solve(setFeature1, () => ({
                  result: optimiseSquad({ pool: prunedPool, maxBudget: DEFAULT_BUDGET }),
                }))
              }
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
            {feature1.status === 'done' && feature1.payload.result.status === 'infeasible' ? (
              <InfeasibleState />
            ) : null}
            {feature1.status === 'done' && feature1.payload.result.status === 'optimal' ? (
              <ResultView
                result={feature1.payload.result}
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
                      solve(setFeature2, () =>
                        assessTransferDecision({
                          pool: prunedPool,
                          maxBudget: currentContext.totalFunds,
                          costById: currentContext.sellingPrices,
                          ownedIds: currentContext.ownedIds,
                          availableTransfers: transfersInput,
                        }),
                      )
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
                    of the 15 players and maximises ownership within the budget, and
                    compares making a transfer now against rolling it for an extra
                    free transfer next week.
                  </p>
                ) : null}
                {feature2.status === 'error' ? <ErrorState message={feature2.message} /> : null}
                {feature2.status === 'done' && feature2.payload.status === 'infeasible' ? (
                  <InfeasibleState />
                ) : null}
                {feature2.status === 'done' && feature2.payload.status === 'optimal' ? (
                  <Feature2Result
                    assessment={feature2.payload}
                    metadata={metadata}
                    currentContext={currentContext}
                    availableTransfers={transfersInput}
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

function signed(value) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}`
}

/**
 * Verdict from the transfer-versus-hold assessment: making the suggested
 * transfer now is compared with rolling it (an extra free transfer next
 * week) over a two-week horizon. See transferDecision.js for the model.
 */
function TransferVerdictCard({ assessment, availableTransfers }) {
  const { verdict } = assessment
  const nextWeekTransfers = Number(availableTransfers) + 1

  // Round the components first, then re-derive the margin from them, so the
  // four displayed figures sum exactly at one decimal place (the raw margin
  // can differ by a tenth after independent rounding).
  const round1 = (value) => Math.round(value * 10) / 10
  const gainNow = round1(assessment.gainNow)
  const gainWithExtra = round1(assessment.gainWithExtra)
  const followUp = round1(assessment.followUp)
  const displayedMargin = 2 * gainNow + followUp - gainWithExtra

  let title
  let reasoning
  if (gainNow <= 0.05) {
    title = 'Hold — no improving transfer exists'
    reasoning =
      'The optimiser cannot improve your squad with the current transfers, so keep the free transfer for next week.'
  } else if (verdict === 'transfer') {
    title = 'Make the transfer'
    reasoning = `Banking ${signed(gainNow)} now wins the two-week comparison by ${signed(
      displayedMargin,
    )}: ${signed(followUp)} of improvement remains reachable next week afterwards.`
  } else {
    title = 'Hold — roll the transfer'
    reasoning = `Rolling wins the two-week comparison by ${signed(-displayedMargin)}: with ${
      nextWeekTransfers
    } free transfers next week the optimiser reaches a squad ${signed(
      gainWithExtra,
    )} better than today's, more than the ${signed(gainNow)} you would bank now.`
  }

  return (
    <Alert>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <div className="mt-2 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          <span>Best move now: {signed(gainNow)}</span>
          <span>Best with one extra transfer: {signed(gainWithExtra)}</span>
          <span>Still reachable next week afterwards: {signed(followUp)}</span>
          <span>Two-week margin: {signed(displayedMargin)}</span>
        </div>
        <p className="text-muted-foreground mt-2 text-xs">
          {reasoning} Proxy assumptions: next week&apos;s prices and ownership look
          like this week&apos;s, and the comparison only looks one week ahead.
          Selling prices are estimates.
        </p>
      </AlertDescription>
    </Alert>
  )
}

function Feature2Result({ assessment, metadata, currentContext, availableTransfers }) {
  const result = assessment.result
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
      <TransferVerdictCard assessment={assessment} availableTransfers={availableTransfers} />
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
