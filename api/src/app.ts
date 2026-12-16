import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { authRouter, requireAuth } from './auth.js'
import { errorHandler } from './http.js'
import { storeRouter } from './routes/store.js'
import { ticketsRouter } from './routes/tickets.js'

export function createApp() {
  const app = express()
  app.use(helmet())
  app.use(cors())
  app.use(express.json({ limit: '100kb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true })
  })
  app.use('/auth', authRouter)
  app.use(requireAuth, storeRouter, ticketsRouter)

  app.use(errorHandler)
  return app
}
