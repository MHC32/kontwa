import { router } from 'expo-router'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { leaveShop } from './push'
import { readSide, readTill, type Side, saveSide, saveTill, type Till } from './saved'

export type Role = 'owner' | 'manager' | 'seller'
export type Seller = { id: number; fullName: string; role: Role }
/** Who is selling right now. In memory only: a closed app asks the next person for their own PIN. */
export type Shift = { token: string; seller: Seller }

type Session = {
  side: Side | null
  till: Till | null
  shift: Shift | null
  chooseSide: (side: Side | null) => Promise<void>
  install: (till: Till | null) => Promise<void>
  start: (shift: Shift | null) => void
}

const SessionContext = createContext<Session | null>(null)

/** Reads what this phone remembers, then holds it for every screen. `ready` stays false until it is read. */
export function SessionProvider({ children, onReady }: { children: ReactNode; onReady?: () => void }) {
  const [ready, setReady] = useState(false)
  const [side, setSide] = useState<Side | null>(null)
  const [till, setTill] = useState<Till | null>(null)
  const [shift, setShift] = useState<Shift | null>(null)

  useEffect(() => {
    Promise.all([readSide(), readTill()]).then(([side, till]) => {
      setSide(side)
      setTill(till)
      setReady(true)
    })
  }, [])
  useEffect(() => {
    if (ready) onReady?.()
  }, [ready, onReady])

  const value = useMemo<Session>(
    () => ({
      side,
      till,
      shift,
      chooseSide: async (next) => {
        await saveSide(next)
        setSide(next)
      },
      // A new shop, or none: whoever was selling for the old one is out.
      install: async (next) => {
        await saveTill(next)
        setShift(null)
        setTill(next)
      },
      start: setShift,
    }),
    [side, till, shift],
  )
  return ready ? <SessionContext.Provider value={value}>{children}</SessionContext.Provider> : null
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession outside SessionProvider')
  return session
}

/** The seller hands the till over: the next person types their own PIN, or the phone turns to the customer's side. */
export function useLeave() {
  const { shift, start, chooseSide } = useSession()
  return async (to: 'seller' | 'customer' = 'seller') => {
    if (shift) leaveShop(shift.token)
    start(null)
    router.replace('/vendeur/pin')
    if (to === 'seller') return
    await chooseSide('customer')
    router.replace('/')
  }
}
