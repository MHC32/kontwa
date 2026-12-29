import { Stack } from 'expo-router'
import { BasketProvider } from '../../lib/basket'
import { usePaymentMethods, useReceiptTexts } from '../../lib/checkout'
import { useAutoSend } from '../../lib/offline'
import { useShelf } from '../../lib/shelf'
import { useColors } from '../../lib/theme'

/** Every seller screen shares one basket: the shelf fills it, the basket screen changes it, checkout pays it. */
export default function SellerLayout() {
  const c = useColors()
  return (
    <BasketProvider>
      <Offline />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right' }} />
    </BasketProvider>
  )
}

/**
 * Nothing on screen. As soon as a seller signs in: the sales made without network leave, and what a cash sale needs
 * (the shelf, the ways to pay, the receipt's words) is copied on the phone, before the network can fail.
 */
function Offline() {
  useAutoSend()
  useShelf()
  usePaymentMethods()
  useReceiptTexts()
  return null
}
