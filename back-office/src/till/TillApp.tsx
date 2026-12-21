import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import '../lib/look'
import { silencePush } from '../lib/push'
import { Toaster } from '../ui/Toaster'
import { type Seller, savedSeller, savedStore, saveSession, saveStore, type TillStore } from './device'
import { forgetShop } from './offline'
import { PinPad } from './PinPad'
import { Sell } from './Sell'
import { Setup } from './Setup'
import { type Basket, EMPTY } from './till'

/** One thing at a time: which shop, who sells, then selling. */
export function TillApp() {
  const queryClient = useQueryClient()
  const [store, setStore] = useState(savedStore)
  const [installing, setInstalling] = useState(false)
  const [seller, setSeller] = useState<Seller | null>(savedSeller)
  // Kept above the PIN: a session that ends in the middle of a sale does not empty the basket.
  const [basket, setBasket] = useState<Basket>(EMPTY)

  const install = (next: TillStore) => {
    saveStore(next)
    setStore(next)
    setInstalling(false)
    if (next.id === store?.id) return
    setBasket(EMPTY) // its prices belong to the other shop
    forgetShop()
  }
  const enter = (session: { token: string; seller: Seller } | null) => {
    saveSession(session)
    setSeller(session?.seller ?? null)
    queryClient.clear() // nothing of the previous person stays: discounts and drawer are their own
  }
  const leave = () => {
    silencePush() // said with the session of the one who leaves, so before it is closed
    enter(null)
  }
  useEffect(() => {
    const lock = () => {
      saveSession(null)
      setSeller(null)
    }
    window.addEventListener('till-locked', lock)
    return () => window.removeEventListener('till-locked', lock)
  }, [])

  return (
    <>
      {!store || installing ? (
        <Setup onInstalled={install} onCancel={store ? () => setInstalling(false) : undefined} />
      ) : !seller ? (
        <PinPad store={store} onEnter={enter} onInstall={() => setInstalling(true)} />
      ) : (
        <Sell store={store} seller={seller} basket={basket} onBasket={setBasket} onLock={leave} />
      )}
      <Toaster />
    </>
  )
}
