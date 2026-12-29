import { type NativeModule, requireOptionalNativeModule } from 'expo'

export type Tap = { kind: 'card' | 'phone'; value: string } | { kind: 'unknown' | 'moved'; value: null }

type Events = {
  /** Something was held against the back of the phone. */
  onTap: (tap: Tap) => void
  /** A till has just read this phone. */
  onRead: () => void
}

declare class KontwaHardware extends NativeModule<Events> {
  nfcState(): 'none' | 'off' | 'on'
  canBeCard(): boolean
  startReading(): void
  stopReading(): void
  beCard(code: string | null): void
}

/** Null where it is not built in: on iOS, and in Expo Go. The screens then offer the QR code and WhatsApp. */
export default requireOptionalNativeModule<KontwaHardware>('KontwaHardware')
