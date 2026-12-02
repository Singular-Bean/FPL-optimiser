import { useState } from 'react'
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

/**
 * Manager ID entry. The ID is public data (visible on any manager's page),
 * so it is kept in localStorage as a convenience and no FPL login exists in
 * this app.
 */
export function ManagerPanel({ managerId, onLoad }) {
  const [value, setValue] = useState(managerId)

  return (
    <Card>
      <CardHeader>
        <CardTitle>My team</CardTitle>
        <CardDescription>
          Enter a manager ID to load that squad from the public API. The ID is the
          number in the manager&apos;s team page URL.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            onLoad(value)
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="manager-id">Manager ID</Label>
            <Input
              id="manager-id"
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder="e.g. 133766"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="w-44"
            />
          </div>
          <Button type="submit" disabled={!value.trim()}>
            Load team
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
