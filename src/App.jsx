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
import { useBootstrapStatic } from '@/hooks/useBootstrapStatic'
import {
  buildPlayerRows,
  findCurrentAndNextGameweek,
  formatDeadline,
  formatPrice,
} from '@/lib/fpl'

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

export default function App() {
  const { data, isPending, isError, error, refetch } = useBootstrapStatic()

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">FPL Data Explorer</h1>
        <p className="text-muted-foreground text-sm">
          Fantasy Premier League data from the public API
        </p>
      </header>

      {isPending ? (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            Loading FPL data…
          </CardContent>
        </Card>
      ) : isError ? (
        <Card>
          <CardHeader>
            <CardTitle>Could not load FPL data</CardTitle>
            <CardDescription>{error.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <GameweekCard events={data.events} />
          <PlayersTable players={buildPlayerRows(data)} />
        </>
      )}
    </div>
  )
}
