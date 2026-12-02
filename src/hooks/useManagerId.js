import { useCallback, useState } from 'react'

const STORAGE_KEY = 'fpl.managerId'

/**
 * The manager ID is public, non-sensitive data (everything fetched with it
 * is public), so persisting it as a convenience preference is within the
 * project's local-storage rules.
 */
function readStoredManagerId() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    const parsed = Number.parseInt(stored ?? '', 10)
    return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : ''
  } catch {
    return ''
  }
}

export function useManagerId() {
  const [managerId, setManagerIdState] = useState(readStoredManagerId)

  const setManagerId = useCallback((value) => {
    const trimmed = String(value ?? '').trim()
    setManagerIdState(trimmed)
    try {
      if (trimmed === '') window.localStorage.removeItem(STORAGE_KEY)
      else window.localStorage.setItem(STORAGE_KEY, trimmed)
    } catch {
      // Storage may be unavailable (private mode); the app works without it.
    }
  }, [])

  return [managerId, setManagerId]
}
