import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { api } from './api'

// The phone's own Firebase token, given to our API: no message goes through anybody else's server.

const CHANNEL = 'shop' // the name the API sends (api/src/push.ts)

// With the app open, the message shows too: the person at the till may be on another screen.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
})

/**
 * This phone's token, or null when the person said no, or without a Firebase project in the build. `ask` shows Android's
 * question: only from a screen about notifications, where it makes sense.
 */
export async function phoneToken(ask: boolean): Promise<string | null> {
  if (Platform.OS !== 'android') return null
  try {
    // Android 13 asks nothing before a channel exists.
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'La vie du magasin',
      importance: Notifications.AndroidImportance.HIGH,
    })
    const { granted } = await (ask ? Notifications.requestPermissionsAsync() : Notifications.getPermissionsAsync())
    if (!granted) return null
    return String((await Notifications.getDevicePushTokenAsync()).data)
  } catch {
    return null // the bell in the app still tells everything
  }
}

/** This phone now tells the person at the till what their role may see. */
export async function followShop(session: string, ask = false): Promise<void> {
  const token = await phoneToken(ask)
  if (token) await api('/push-tokens', { method: 'PUT', token: session, body: { token } }).catch(() => {})
}

/** The till is closed: nobody's notifications on a phone nobody is signed in to. */
export async function leaveShop(session: string): Promise<void> {
  const token = await phoneToken(false)
  if (token) await api('/push-tokens/forget', { method: 'POST', token: session, body: { token } }).catch(() => {})
}
