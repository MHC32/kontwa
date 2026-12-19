import { useEffect } from 'react'
import { useSearchParams } from 'react-router'

/** The filters of a list live in the address: Back, a refresh or a shared link find the same list again. */
export function useFilters() {
  const [params, setParams] = useSearchParams()
  const set = (change: Record<string, string>) =>
    setParams(
      (current) => {
        if (!('page' in change)) current.delete('page') // another list starts at its first page
        for (const [name, value] of Object.entries(change)) value ? current.set(name, value) : current.delete(name)
        return current
      },
      { replace: true },
    )
  return { params, set, page: Math.max(1, Math.floor(Number(params.get('page'))) || 1) }
}

/** Cancelling or archiving the last line of the last page leaves it empty: go back to the first. */
export function useExistingPage({ page, set }: ReturnType<typeof useFilters>, shown: number | undefined, total: number | undefined) {
  const lost = page > 1 && shown === 0 && total !== undefined && total > 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: `set` is new on every render, and only `lost` matters
  useEffect(() => {
    if (lost) set({ page: '' })
  }, [lost])
}
