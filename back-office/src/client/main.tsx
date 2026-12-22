import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { retry } from '../lib/api'
import '../index.css'
import '../lib/look'
import { ClientApp } from './ClientApp'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry } } })

// Kept for when there is no network: the page, and the last points seen. The payment code needs nothing else.
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/client-sw.js', { scope: '/client/' }).catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ClientApp />
    </QueryClientProvider>
  </StrictMode>,
)
