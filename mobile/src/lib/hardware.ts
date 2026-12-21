import { useEffect, useState } from 'react'
// biome-ignore lint/correctness/useReactNativePlatformComponents: only called behind Platform.OS
import { AppState, PermissionsAndroid, Platform } from 'react-native'
import KontwaHardware, { type Tap } from '../../modules/kontwa-hardware'

/** Null on a phone, or in a build, without our native module. */
export const hardware = KontwaHardware

/** Whether this phone can read a card now. Asked again on each return to the app: NFC is switched on in Android's settings. */
export function useNfc() {
  const [state, setState] = useState(() => hardware?.nfcState() ?? 'none')
  useEffect(() => {
    const back = AppState.addEventListener('change', (now) => {
      if (now === 'active') setState(hardware?.nfcState() ?? 'none')
    })
    return () => back.remove()
  }, [])
  return state
}

/** Listens for cards and phones as long as the screen is there and `on`. */
export function useTaps(on: boolean, onTap: (tap: Tap) => void) {
  useEffect(() => {
    if (!on || !hardware) return
    hardware.startReading()
    return () => hardware?.stopReading()
  }, [on])
  useEffect(() => {
    if (!on || !hardware) return
    const listener = hardware.addListener('onTap', onTap)
    return () => listener.remove()
  }, [on, onTap])
}

/** Android 12 and later ask the person before an app speaks to a Bluetooth device. */
export async function mayUseBluetooth(): Promise<boolean> {
  if (Platform.OS !== 'android') return false
  if (Number(Platform.Version) < 31) return true
  const answer = await PermissionsAndroid.request('android.permission.BLUETOOTH_CONNECT')
  return answer === 'granted'
}
