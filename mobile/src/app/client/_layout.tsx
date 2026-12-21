import { Stack } from 'expo-router'
import { CustomerProvider, useCustomer } from '../../lib/customer'
import { useColors } from '../../lib/theme'
import { LinkPhone } from '../../ui/LinkPhone'

/** The customer side. Before a shop has linked this phone there is one thing to do, whatever screen was asked for. */
export default function CustomerLayout() {
  return (
    <CustomerProvider>
      <Screens />
    </CustomerProvider>
  )
}

function Screens() {
  const c = useColors()
  const { phone } = useCustomer()
  if (!phone) return <LinkPhone />
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'none' }} />
}
