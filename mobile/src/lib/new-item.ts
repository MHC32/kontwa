import type { Product } from '../../../shared/basket'
import { ApiError, api } from './api'
import { isCut } from './offline'
import { findProducts } from './shelf'

// Screens 36 and 37: an item made at the till from the code just scanned, by someone with the right to change items.

/** The longest barcode the API keeps (api/src/routes/catalog.ts, `reference`). */
export const MAX_CODE = 40

/** An EAN-13 as printed under its bars, "7 501031 311309"; any other code as it is. */
export const spaced = (code: string) => (/^\d{13}$/.test(code) ? `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}` : code)

/** Said when the network is gone: an item is never made on the phone alone, it would have no id to sell under. */
export const NO_NETWORK = 'Sans connexion, l’article ne peut pas être créé. Réessayez quand le réseau revient.'

const OPEN_FOOD_FACTS = 'https://world.openfoodfacts.org/api/v2/product/'
const NAME_MAX = 80 // the API's own limit

/**
 * The name Open Food Facts gives this code, with its size ("Jus de mangue 1 L"), or "" when it has none, does not answer
 * in time or there is no network: a proposal the seller can change, never a reason to stop. Not through `api()`: a slow
 * answer here must not mark the till as offline. Only the code leaves the phone.
 */
export async function suggestName(code: string, ms = 3000): Promise<string> {
  if (!/^\d{8,14}$/.test(code)) return '' // what it knows are the codes of goods: EAN, UPC
  try {
    const res = await fetch(`${OPEN_FOOD_FACTS}${code}.json?fields=product_name_fr,product_name,quantity`, {
      signal: AbortSignal.timeout(ms),
      headers: { Accept: 'application/json', 'User-Agent': 'Kontwa/1.0' },
    })
    if (!res.ok) return ''
    const data = (await res.json()) as { status?: number; product?: { product_name_fr?: string; product_name?: string; quantity?: string } }
    const name = (data.status === 1 && (data.product?.product_name_fr || data.product?.product_name)) || ''
    const size = data.product?.quantity?.trim() ?? ''
    const full = size && !name.toLowerCase().includes(size.toLowerCase()) ? `${name.trim()} ${size}` : name.trim()
    return name.trim() ? full.slice(0, NAME_MAX).trim() : ''
  } catch {
    return ''
  }
}

const MAX_PHOTO = 2 * 1024 * 1024 // what the API takes

/** The smallest size the camera offers that still fills a big tile on a sharp screen, as the back-office's 800 px. */
export function photoSize(sizes: string[]): string | undefined {
  const long = (size: string) => Math.max(...size.split('x').map(Number))
  const usable = sizes.filter((size) => /^\d+x\d+$/.test(size)).sort((a, b) => long(a) - long(b))
  return usable.find((size) => long(size) >= 800) ?? usable.at(-1)
}

export type NewItem = { name: string; priceCents: number; stock: number; categoryId: number | null; barcode: string }

/** The item as the till sells it, read back with its taxes and photo rather than made up here. */
async function readBack(storeId: number, token: string, barcode: string): Promise<Product | null> {
  return (await findProducts(storeId, token, barcode, null, 5)).find((p) => p.barcode === barcode) ?? null
}

/**
 * Creates the item, then sends its photo. `made` keeps the id once the API has it: a second press after a failed photo
 * never makes a second item. A first answer lost on the way comes back as `barcode_taken`: the item found under its code
 * is that one. Answers the item as the till now sells it, and whether the photo could not be sent.
 */
export async function createItem(
  item: NewItem,
  photoUri: string | null,
  { storeId, token, made }: { storeId: number; token: string; made: { id: number | null; photo: boolean } },
): Promise<{ product: Product | null; photoFailed: boolean }> {
  try {
    if (made.id === null) {
      const body = { ...item, soldBy: 'unit', trackStock: true, costCents: null, sku: null, lowStockAt: null }
      try {
        made.id = (await api<{ id: number }>('/store/products', { method: 'POST', body, token })).id
      } catch (error) {
        const known = error instanceof ApiError && error.code === 'barcode_taken' ? await readBack(storeId, token, item.barcode) : null
        if (!known) throw error
        made.id = known.id
      }
    }
    let photoFailed = false
    if (photoUri && !made.photo) {
      try {
        const photo = await (await fetch(photoUri)).blob()
        if (photo.size > MAX_PHOTO) throw new Error('too big')
        await api(`/store/products/${made.id}/photo`, { method: 'PUT', body: photo, token })
        made.photo = true
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) throw error
        photoFailed = true // the item is there all the same; the photo can be added from the back-office
      }
    }
    return { product: await readBack(storeId, token, item.barcode).catch(() => null), photoFailed }
  } catch (error) {
    throw isCut(error) ? new Error(NO_NETWORK) : error
  }
}
