import { Redirect } from 'expo-router'
import { useSession } from '../lib/session'

/** Where the phone opens: the choice the first time, then always the same side. */
export default function Start() {
  const { side, till, shift } = useSession()
  if (side === 'customer') return <Redirect href="/client" />
  if (side === 'seller') return <Redirect href={!till ? '/vendeur/installer' : !shift ? '/vendeur/pin' : '/vendeur'} />
  return <Redirect href="/bienvenue" />
}
