import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { retry } from './lib/api'
import { routes } from './routes'
import './index.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry } } })
// Created here, not next to the routes: creating it starts loading the current page, which tests must not do.
const router = createBrowserRouter(routes)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
