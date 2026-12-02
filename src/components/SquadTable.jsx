import { Badge } from '@/components/ui/badge'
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
import { formatPrice, formatRole } from '@/lib/fpl'

const OWNERSHIP_MISSING_LABEL = '—'

function ownershipLabel(ownership) {
  return typeof ownership === 'number' ? `${ownership.toFixed(1)}%` : OWNERSHIP_MISSING_LABEL
}

/**
 * Squad table shared by the current squad and optimiser results. Rows come
 * pre-joined and sorted (see buildSquadDisplayRows). Prices for an owned
 * squad are derived estimates, so the caller says so in the description.
 */
export function SquadTable({ title, description, rows }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead>Player</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Position</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Owned</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={`${row.id}-${row.role}`}>
                  <TableCell className="whitespace-nowrap">
                    {formatRole(row.role)}
                    {row.captain ? (
                      <Badge className="ml-2" variant="default">
                        C
                      </Badge>
                    ) : null}
                    {row.viceCaptain ? (
                      <Badge className="ml-2" variant="outline">
                        V
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell>{row.teamName}</TableCell>
                  <TableCell>{row.positionLabel}</TableCell>
                  <TableCell className="text-right">{formatPrice(row.price)}</TableCell>
                  <TableCell className="text-right">{ownershipLabel(row.ownership)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
