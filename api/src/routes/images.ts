import express, { Router } from 'express'
import { z } from 'zod'
import { authOf, requireRight } from '../auth.js'
import { pool, withTransaction } from '../db/pool.js'
import { HttpError } from '../http.js'

/** Before requireAuth: the login screen shows the store's logo. An id cannot be guessed, and a replaced image gets a new one. */
export const publicImagesRouter = Router()
export const imagesRouter = Router()

publicImagesRouter.get('/:id', async (req, res) => {
  const { rows } = await pool.query<{ type: string; data: Buffer }>('SELECT type, data FROM images WHERE id = $1', [z.uuid().parse(req.params.id)])
  if (!rows[0]) throw new HttpError(404, 'image_not_found', 'Image introuvable')
  res.type(rows[0].type).set('Cache-Control', 'public, max-age=31536000, immutable').send(rows[0].data)
})

/** The first bytes say what a file is; its name and the Content-Type only say what the sender claims. No SVG: it can carry scripts. */
function imageType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

const TARGETS = {
  photo: { table: 'products', column: 'photo_id', notFound: 'Article introuvable' },
  logo: { table: 'stores', column: 'logo_id', notFound: 'Magasin introuvable' },
} as const

/** Puts an image in place of the current one, or removes it with null. The old one is deleted: nothing else points to it. */
export async function setImage(target: keyof typeof TARGETS, id: number, businessId: number, data: Buffer | null): Promise<string | null> {
  const type = data && imageType(data)
  if (data && !type) throw new HttpError(415, 'image_type', 'Choisissez une image PNG, JPG ou WebP')
  const { table, column, notFound } = TARGETS[target]
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ old: string | null }>(`SELECT ${column} AS old FROM ${table} WHERE id = $1 AND business_id = $2 FOR UPDATE`, [
      id,
      businessId,
    ])
    if (!rows[0]) throw new HttpError(404, 'not_found', notFound)
    const added = data
      ? await db.query<{ id: string }>('INSERT INTO images (business_id, type, data) VALUES ($1, $2, $3) RETURNING id', [businessId, type, data])
      : null
    const imageId = added?.rows[0]?.id ?? null
    await db.query(`UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [id, imageId])
    await db.query('DELETE FROM images WHERE id = $1', [rows[0].old])
    return imageId
  })
}

// After requireRole: nobody uploads two megabytes before being refused.
const readFile = express.raw({ type: () => true, limit: '2mb' })
const bytes = (body: unknown) => (Buffer.isBuffer(body) ? body : Buffer.alloc(0))
const productId = (text: unknown) => z.coerce.number().int().positive().parse(text)

imagesRouter.put('/store/products/:id/photo', requireRight('items'), readFile, async (req, res) => {
  res.json({ photoId: await setImage('photo', productId(req.params.id), authOf(res.locals).businessId, bytes(req.body)) })
})

imagesRouter.delete('/store/products/:id/photo', requireRight('items'), async (req, res) => {
  await setImage('photo', productId(req.params.id), authOf(res.locals).businessId, null)
  res.status(204).end()
})

imagesRouter.put('/settings/store/logo', requireRight('settings'), readFile, async (req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  res.json({ logoId: await setImage('logo', storeId, businessId, bytes(req.body)) })
})

imagesRouter.delete('/settings/store/logo', requireRight('settings'), async (_req, res) => {
  const { businessId, storeId } = authOf(res.locals)
  await setImage('logo', storeId, businessId, null)
  res.status(204).end()
})
