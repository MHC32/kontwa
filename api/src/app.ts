import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { adminRouter } from './admin/index.js'
import { supportView } from './admin/routes/support.js'
import { authRouter, requireAuth } from './auth.js'
import { config } from './config.js'
import { errorHandler } from './http.js'
import { notificationsRouter } from './notifications.js'
import { intentsRouter, providerRouter } from './payments/mobile.js'
import { pushRouter } from './push.js'
import { accountsRouter } from './routes/accounts.js'
import { catalogRouter } from './routes/catalog.js'
import { catalogFilesRouter } from './routes/catalog-files.js'
import { customerAppRouter, customerPhonesRouter } from './routes/customer-app.js'
import { customerFilesRouter } from './routes/customer-files.js'
import { customersRouter } from './routes/customers.js'
import { devicesRouter } from './routes/devices.js'
import { discountsRouter } from './routes/discounts.js'
import { employeesRouter } from './routes/employees.js'
import { familiesRouter } from './routes/families.js'
import { imagesRouter, publicImagesRouter } from './routes/images.js'
import { modifiersRouter } from './routes/modifiers.js'
import { moncashRouter } from './routes/moncash.js'
import { openTicketsRouter } from './routes/open-tickets.js'
import { purchasesRouter } from './routes/purchases.js'
import { reportsRouter } from './routes/reports.js'
import { restaurantRouter } from './routes/restaurant.js'
import { salesReportsRouter } from './routes/sales-reports.js'
import { settingsRouter } from './routes/settings.js'
import { shiftsRouter } from './routes/shifts.js'
import { stockRouter } from './routes/stock.js'
import { storeRouter } from './routes/store.js'
import { storeCardsRouter } from './routes/store-cards.js'
import { storeTicketsRouter } from './routes/store-tickets.js'
import { storesRouter } from './routes/stores.js'
import { supportAccessesRouter } from './routes/support-accesses.js'
import { taxesRouter } from './routes/taxes.js'
import { ticketsRouter } from './routes/tickets.js'
import { timecardsRouter } from './routes/timecards.js'
import { requireWritable, subscriptionRouter } from './subscription.js'

/** Everything a shop reaches once signed in. The support view reads the same routes (admin/routes/support.ts). */
const shopRouters = [
  storeRouter,
  storesRouter,
  devicesRouter,
  imagesRouter,
  settingsRouter,
  moncashRouter,
  employeesRouter,
  catalogFilesRouter, // before catalogRouter, which would read "export" as an item
  catalogRouter,
  familiesRouter,
  modifiersRouter,
  taxesRouter,
  purchasesRouter,
  stockRouter,
  shiftsRouter,
  timecardsRouter,
  discountsRouter,
  openTicketsRouter,
  restaurantRouter,
  ticketsRouter,
  storeTicketsRouter,
  storeCardsRouter,
  customerFilesRouter, // before customersRouter, which would read "export" as a customer
  customersRouter,
  customerPhonesRouter,
  reportsRouter,
  salesReportsRouter,
  intentsRouter,
  notificationsRouter,
  pushRouter,
  subscriptionRouter,
  supportAccessesRouter,
]

export function createApp() {
  const app = express()
  app.use(helmet())
  // The team console first, with its own origins and cookie: nothing under /admin reaches the shops' routes.
  app.use('/admin', cors({ origin: config.adminOrigins, credentials: true }), express.json({ limit: '100kb' }), supportView(shopRouters), adminRouter)
  // Only the back-office may call with its cookie; the till sends a Bearer token and needs no CORS.
  app.use(cors({ origin: config.allowedOrigins, credentials: true }))
  app.use(['/store/products/import', '/customers/import'], express.json({ limit: '3mb' })) // a whole catalog, or address book, in one file
  app.use(express.json({ limit: '100kb' }))

  app.get('/health', (_req, res) => {
    res.json({ ok: true })
  })
  app.use('/auth', authRouter, accountsRouter)
  app.use('/provider', providerRouter) // before requireAuth: authenticated by its signature
  app.use('/images', publicImagesRouter)
  app.use('/customer', customerAppRouter) // the customer's phone has its own token
  app.use(requireAuth, requireWritable, ...shopRouters) // after the grace, an unpaid back-office reads but no longer writes; the till always sells

  app.use(errorHandler)
  return app
}
