import { lineTotalCents } from '../money.js'
import { pool } from './pool.js'

const TIMEZONE = 'America/Port-au-Prince'

/** Small deterministic random generator: the same demo every time, so screenshots and the README stay true. */
function mulberry32(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Fictional sales over the last `days` days, for the demo dashboard only (never used by tests).
 * Written straight to the tables in one transaction: the till rules (stock, rounding) are not replayed,
 * and weekly deliveries of what was sold bring the stock back to where the seed left it. Prices are multiples of 5 HTG, so cash needs no rounding.
 */
export async function addDemoHistory(days = 30): Promise<number> {
  const random = mulberry32(509)
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const products = (
      await db.query<{ id: number; name: string; price_cents: number; cost_cents: number | null }>(
        `SELECT id, name, price_cents, cost_cents FROM products WHERE price_cents IS NOT NULL AND sold_by = 'unit' ORDER BY id`,
      )
    ).rows
    // Rice, oil and water sell more often than toothpaste: repeat them in the draw.
    const weighted = products.flatMap((p) => (p.id <= 2 || p.name.startsWith('Eau') ? [p, p, p] : [p]))
    const stores = (await db.query<{ id: number }>('SELECT id FROM stores ORDER BY id')).rows
    const sellersOf = new Map<number, Array<{ id: number }>>()
    for (const store of stores) {
      const { rows } = await db.query<{ id: number }>(
        `SELECT e.id FROM employees e JOIN employee_stores es ON es.employee_id = e.id WHERE es.store_id = $1 AND e.status = 'active' ORDER BY e.id`,
        [store.id],
      )
      sellersOf.set(store.id, rows)
    }
    const owner = (await db.query<{ id: number }>(`SELECT id FROM employees WHERE role = 'owner'`)).rows[0]!
    const methods = (
      await db.query<{ id: number; store_id: number; name: string; kind: string }>(
        // Not the store card: a payment without a card behind it would be a lie.
        `SELECT id, store_id, name, kind FROM payment_methods WHERE kind <> 'store_card' ORDER BY id`,
      )
    ).rows

    // Today only gets the hours already past: no sale in the future.
    const nowHour = (await db.query<{ h: number }>('SELECT extract(hour FROM now() AT TIME ZONE $1)::int AS h', [TIMEZONE])).rows[0]!.h
    let count = 0
    for (let back = days - 1; back >= 0; back--) {
      const lastHour = back === 0 ? Math.min(nowHour, 19) : 19
      if (lastHour <= 7) continue
      const saturday = new Date(Date.now() - back * 86_400_000).getUTCDay() === 6
      const tickets = Math.round(((saturday ? 22 : 12) + random() * 8) * ((lastHour - 7) / 12))
      for (let n = 0; n < tickets; n++) {
        const hour = 7 + Math.floor(random() * (lastHour - 7))
        const minute = Math.floor(random() * 60)
        const lines = new Map<number, { product: (typeof products)[number]; quantity: number }>()
        const size = 1 + Math.floor(random() * 4)
        for (let i = 0; i < size; i++) {
          const product = pick(weighted)
          const line = lines.get(product.id) ?? { product, quantity: 0 }
          line.quantity += 1 + Math.floor(random() * 2)
          lines.set(product.id, line)
        }
        const total = [...lines.values()].reduce((sum, l) => sum + lineTotalCents(l.product.price_cents, l.quantity), 0)
        const cancelled = random() < 0.03
        // The first shop is the busy one: about two sales out of three.
        const storeId = stores.length > 1 && random() > 0.65 ? stores[1]!.id : stores[0]!.id
        const here = methods.filter((m) => m.store_id === storeId)
        const method = random() < 0.7 ? here.find((m) => m.kind === 'cash')! : pick(here.filter((m) => m.kind !== 'cash'))
        const seller = pick(sellersOf.get(storeId)!)
        const { rows } = await db.query<{ id: number }>(
          `INSERT INTO tickets (code, store_id, employee_id, total_cents, status, created_at, cancelled_at, cancelled_by, cancel_reason)
           SELECT $1, $10, $2, $3, $4, c.at, CASE WHEN $4 = 'cancelled' THEN c.at + interval '5 minutes' END,
                  CASE WHEN $4 = 'cancelled' THEN $5::int END, CASE WHEN $4 = 'cancelled' THEN 'Erreur de saisie' END
           FROM (SELECT ((now() AT TIME ZONE $9)::date - $6::int + make_time($7, $8, 0)) AT TIME ZONE $9 AS at) c
           RETURNING id`,
          [
            `DEMO${String(++count).padStart(5, '0')}`,
            seller.id,
            total,
            cancelled ? 'cancelled' : 'completed',
            owner.id,
            back,
            hour,
            minute,
            TIMEZONE,
            storeId,
          ],
        )
        const ticketId = rows[0]!.id
        for (const { product, quantity } of lines.values()) {
          await db.query(
            `INSERT INTO ticket_items (ticket_id, product_id, name, unit_price_cents, quantity, cost_cents, line_total_cents)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [ticketId, product.id, product.name, product.price_cents, quantity, product.cost_cents, lineTotalCents(product.price_cents, quantity)],
          )
        }
        const tendered = method.kind === 'cash' ? Math.ceil(total / 50_000) * 50_000 : null // paid with 500 HTG notes
        await db.query(
          `INSERT INTO payments (ticket_id, method_id, method_name, kind, amount_cents, tendered_cents, change_cents, created_at)
           SELECT $1, $2, $3, $4, $5, $6, $7, created_at FROM tickets WHERE id = $1`,
          [ticketId, method.id, method.name, method.kind, total, tendered, tendered === null ? 0 : tendered - total],
        )
      }
    }
    // The same stories told by the stock: a delivery each Monday-like day covers the sales of the seven days after it.
    await db.query(
      `WITH sold AS (
         SELECT t.store_id, i.product_id, t.id AS ticket_id, t.employee_id, t.created_at AS at, i.quantity,
                floor(extract(epoch FROM t.created_at - start.at) / 604800)::int AS week
         FROM tickets t JOIN ticket_items i ON i.ticket_id = t.id JOIN products p ON p.id = i.product_id AND p.track_stock,
              (SELECT ((now() AT TIME ZONE $1)::date - $2::int + time '06:30') AT TIME ZONE $1 AS at) start
         WHERE t.status = 'completed'
       ), moves AS (
         SELECT store_id, product_id, -quantity AS quantity, 'sale' AS reason, employee_id, ticket_id, at FROM sold
         UNION ALL
         SELECT store_id, product_id, sum(quantity), 'receipt', $3::int, NULL,
                ((now() AT TIME ZONE $1)::date - $2::int + week * 7 + time '06:30') AT TIME ZONE $1
         FROM sold GROUP BY store_id, product_id, week
       )
       INSERT INTO stock_movements (store_id, product_id, quantity, stock_after, reason, employee_id, ticket_id, created_at)
       SELECT m.store_id, m.product_id, m.quantity,
              sp.stock + sum(m.quantity) OVER (PARTITION BY m.store_id, m.product_id ORDER BY m.at, m.quantity DESC, m.ticket_id ROWS UNBOUNDED PRECEDING),
              m.reason, m.employee_id, m.ticket_id, m.at
       FROM moves m JOIN store_products sp USING (store_id, product_id) ORDER BY m.at, m.quantity DESC, m.ticket_id, m.product_id`,
      [TIMEZONE, days - 1, owner.id],
    )
    await db.query('COMMIT')
    return count
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}
