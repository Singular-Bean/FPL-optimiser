import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { formatPrice } from '@/lib/fpl'

function DiffList({ heading, rows }) {
  return (
    <div className="min-w-40 flex-1">
      <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
        {heading}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm">None</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {rows.map((row) => (
            <li key={`${heading}-${row.id}`} className="flex justify-between gap-4">
              <span className="font-medium">{row.name}</span>
              <span className="text-muted-foreground whitespace-nowrap">
                {formatPrice(row.price)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Players out and in between the current squad and an optimised squad. */
export function TransferDiff({ outRows, inRows }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Transfers</CardTitle>
        <CardDescription>
          Changes needed to move from the current squad to the optimised squad
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-8">
        <DiffList heading="Out" rows={outRows} />
        <DiffList heading="In" rows={inRows} />
      </CardContent>
    </Card>
  )
}
