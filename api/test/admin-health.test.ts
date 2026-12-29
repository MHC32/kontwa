import request from 'supertest'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import { seed } from '../src/db/seed.js'
import { installTill, resetTeam, teamMember } from './helpers.js'

const app = createApp()

beforeEach(async () => {
  await migrate()
  await seed()
  await resetTeam()
})
afterAll(() => pool.end())

it('measures what exists and says what does not', async () => {
  const tech = await teamMember('tech')
  await pool.query(
    `INSERT INTO payment_methods (store_id, name, kind) VALUES (1, 'MonCash', 'mobile');
     INSERT INTO payment_intents (store_id, method_id, employee_id, amount_cents, provider_ref, created_at)
     SELECT 1, (SELECT min(id) FROM payment_methods WHERE kind = 'mobile'), min(id), 5000, 'stuck-1', now() - interval '20 minutes' FROM employees`,
  )
  await installTill(1)
  await pool.query(`UPDATE devices SET created_at = now() - interval '3 days'`) // installed, and no PIN typed on it since
  const health = (await request(app).get('/admin/health').set('Cookie', tech.cookie)).body
  expect(health.mobilePayments).toMatchObject({ stuck: 1, stuckShops: 1 })
  expect(health.silentTills.tills).toMatchObject([{ name: 'Test', businessName: 'Boutik Solèy', lastPinAt: null }])
  expect(health.notMeasured.map((m: { key: string }) => m.key)).toContain('offline_queues')
  const billing = await teamMember('billing')
  expect((await request(app).get('/admin/health').set('Cookie', billing.cookie)).status).toBe(403)
})
