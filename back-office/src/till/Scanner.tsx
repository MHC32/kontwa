import { useEffect, useRef, useState } from 'react'
import { Alert } from '../ui/messages'
import { Sheet } from '../ui/Sheet'

// Barcode Detection: Chrome on Android. Not in TypeScript's DOM types yet.
type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> }
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector
  }
}
export const canScan = () => window.BarcodeDetector !== undefined && navigator.mediaDevices !== undefined
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'] // qr_code: the customer's phone
const PAUSE_MS = 1500 // the same item held in front of the camera is not sold ten times

/** The phone's camera reads codes one after the other until it is closed. */
export function Scanner({
  title = 'Scanner un article',
  status,
  onCode,
  onClose,
}: {
  title?: string
  status: string
  onCode: (code: string) => void
  onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const latest = useRef(onCode)
  useEffect(() => {
    latest.current = onCode
  })
  useEffect(() => {
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setTimeout>
    let closed = false
    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      const screen = video.current
      if (closed || !screen || !window.BarcodeDetector) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      screen.srcObject = stream
      await screen.play()
      const detector = new window.BarcodeDetector({ formats: FORMATS })
      const look = async () => {
        const [found] = await detector.detect(screen).catch(() => [])
        if (closed) return
        if (found) {
          navigator.vibrate?.(60)
          latest.current(found.rawValue)
        }
        timer = setTimeout(look, found ? PAUSE_MS : 150)
      }
      look()
    }
    start().catch(() => !closed && setError('Autorisez la caméra pour ce site dans les réglages du navigateur.'))
    return () => {
      closed = true
      clearTimeout(timer)
      for (const track of stream?.getTracks() ?? []) track.stop()
    }
  }, [])
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="flex flex-col gap-4 px-5 py-5">
        {error ? (
          <Alert>{error}</Alert>
        ) : (
          <div className="relative overflow-hidden rounded-[18px] bg-slot">
            <video ref={video} muted playsInline className="aspect-[3/4] w-full object-cover" />
            <span aria-hidden="true" className="absolute inset-x-8 top-1/2 h-0.5 bg-danger-strong" />
          </div>
        )}
        <p role="status" className="min-h-12 text-center font-semibold text-lg">
          {status || 'Placez le code-barres devant la caméra.'}
        </p>
      </div>
    </Sheet>
  )
}
