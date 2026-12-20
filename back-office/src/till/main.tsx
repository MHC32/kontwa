import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiError, retry } from '../lib/api'
import '../index.css'
import { TillApp } from './TillApp'

// A day has passed, the account was switched off or the till blocked: back to the PIN, whatever was being asked.
const LOCKS = new Set(['unauthenticated', 'inactive', 'store_forbidden', 'device_blocked'])
const onError = (error: Error) => {
  if (error instanceof ApiError && LOCKS.has(error.code)) {
    window.dispatchEvent(new Event('till-locked'))
  }
}
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry } },
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TillApp />
    </QueryClientProvider>
  </StrictMode>,
)
