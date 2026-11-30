import { useQuery } from '@tanstack/react-query'
import { getBootstrapStatic } from '@/api/fpl'

/**
 * Bootstrap-static is the season-wide metadata endpoint; it changes rarely,
 * so a five-minute stale time avoids refetching on every visit.
 */
export function useBootstrapStatic() {
  return useQuery({
    queryKey: ['fpl', 'bootstrap'],
    queryFn: ({ signal }) => getBootstrapStatic({ signal }),
    staleTime: 5 * 60 * 1000,
  })
}
