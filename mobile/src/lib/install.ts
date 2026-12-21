import { api } from './api'
import type { Till } from './saved'

export type Shop = { id: number; name: string; address: string | null; logoId: string | null }

/** A manager's account, for this once: it lists the shops they may install a till for. It is never kept. */
export async function signInManager(identifier: string, password: string) {
  const { token } = await api<{ token: string }>('/auth/login', { method: 'POST', body: { identifier: identifier.trim(), password } })
  const { stores } = await api<{ stores: Shop[] }>('/me', { token })
  return { token, stores }
}

/** Names this phone in the shop's list of tills. The device token it gets back is all the phone keeps. */
export async function installTill(managerToken: string, shop: Shop, deviceName: string): Promise<Till> {
  const { token } = await api<{ token: string }>('/devices', {
    method: 'POST',
    token: managerToken,
    body: { storeId: shop.id, name: deviceName.trim() },
  })
  return { storeId: shop.id, name: shop.name, address: shop.address, logoId: shop.logoId, device: token, deviceName: deviceName.trim() }
}
