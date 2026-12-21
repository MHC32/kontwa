import { Figtree_400Regular, Figtree_600SemiBold, Figtree_700Bold } from '@expo-google-fonts/figtree'
import { Gabarito_700Bold } from '@expo-google-fonts/gabarito'
import { SometypeMono_400Regular, SometypeMono_700Bold } from '@expo-google-fonts/sometype-mono'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState } from 'react'
import { retry } from '../lib/api'
import { SessionProvider } from '../lib/session'
import { useColors } from '../lib/theme'

SplashScreen.preventAutoHideAsync()

/** The sun stays on screen until the fonts and what the phone remembers are both read: no flash of a wrong screen. */
export default function RootLayout() {
  const [fonts, fontError] = useFonts({
    Gabarito_700Bold,
    Figtree_400Regular,
    Figtree_600SemiBold,
    Figtree_700Bold,
    SometypeMono_400Regular,
    SometypeMono_700Bold,
  })
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry }, mutations: { retry: false } } }))
  const c = useColors()
  const hide = useCallback(() => SplashScreen.hideAsync(), [])
  if (!fonts && !fontError) return null
  return (
    <QueryClientProvider client={client}>
      <SessionProvider onReady={hide}>
        <StatusBar style="auto" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'fade' }} />
      </SessionProvider>
    </QueryClientProvider>
  )
}
