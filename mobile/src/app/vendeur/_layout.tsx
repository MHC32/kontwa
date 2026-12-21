import { Stack } from 'expo-router'
import { BasketProvider } from '../../lib/basket'
import { useColors } from '../../lib/theme'

/** Every seller screen shares one basket: the shelf fills it, the basket screen changes it, checkout pays it. */
export default function SellerLayout() {
  const c = useColors()
  return (
    <BasketProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }} />
    </BasketProvider>
  )
}
