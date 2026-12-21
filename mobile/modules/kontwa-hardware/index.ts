import { type NativeModule, requireOptionalNativeModule } from 'expo'

export type Tap = { kind: 'card' | 'phone'; value: string } | { kind: 'unknown' | 'moved'; value: null }
export type PairedDevice = { address: string; name: string }

type Events = {
  /** Something was held against the back of the phone. */
  onTap: (tap: Tap) => void
  /** A till has just read this phone. */
  onRead: () => void
  onPrinter: (state: { connected: boolean }) => void
}

declare class KontwaHardware extends NativeModule<Events> {
  pairedDevices(): PairedDevice[]
  connectedPrinter(): string | null
  connectPrinter(address: string): Promise<void>
  print(address: string, data: Uint8Array): Promise<void>
  forgetPrinter(): Promise<void>
  rasterImage(url: string, width: number): Promise<Uint8Array>
  nfcState(): 'none' | 'off' | 'on'
  canBeCard(): boolean
  startReading(): void
  stopReading(): void
  beCard(code: string | null): void
}

/** Null where it is not built in: on iOS, and in Expo Go. The screens then offer the QR code and WhatsApp. */
export default requireOptionalNativeModule<KontwaHardware>('KontwaHardware')
