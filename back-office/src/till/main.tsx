import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiError } from '../lib/api'
import '../index.css'
import { TillApp } from './TillApp'

// A day has passed, or the account was switched off: back to the PIN, whatever was being asked.
const onError = (error: Error) => {
  if (error instanceof ApiError && (error.code === 'unauthenticated' || error.code === 'inactive' || error.code === 'store_forbidden')) {
    window.dispatchEvent(new Event('till-locked'))
  }
}
const queryClient = new QueryClient({ queryCache: new QueryCache({ onError }), mutationCache: new MutationCache({ onError }) })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TillApp />
    </QueryClientProvider>
  </StrictMode>,
)
