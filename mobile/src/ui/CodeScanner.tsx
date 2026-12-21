import { type BarcodeType, CameraView, useCameraPermissions } from 'expo-camera'
import { useRef } from 'react'
import { Linking, StyleSheet, Text, Vibration, View } from 'react-native'
import { font, useColors } from '../lib/theme'
import { Button } from './Button'

// What is printed on goods in shops, and QR codes for customers' phones.
const PRODUCTS: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'itf14']
const AGAIN_MS = 1800

type Props = { onCode: (code: string) => void; qrOnly?: boolean; paused?: boolean; hint: string }

/** The camera, reading codes. The same code held in front of it counts once, until it leaves for a moment. */
export function CodeScanner({ onCode, qrOnly = false, paused = false, hint }: Props) {
  const c = useColors()
  const [permission, ask] = useCameraPermissions()
  const last = useRef({ code: '', at: 0 })
  if (!permission) return <View style={styles.fill} />
  if (!permission.granted) {
    return (
      <View style={[styles.fill, styles.ask]}>
        <Text style={[styles.askText, { color: c.text }]}>Kontwa a besoin de la caméra pour lire les codes. Aucune photo n’est prise.</Text>
        <Button
          label={permission.canAskAgain ? 'Autoriser la caméra' : 'Ouvrir les réglages'}
          onPress={() => (permission.canAskAgain ? ask() : Linking.openSettings())}
        />
      </View>
    )
  }
  const read = ({ data }: { data: string }) => {
    const now = Date.now()
    const same = data === last.current.code && now - last.current.at < AGAIN_MS
    last.current = { code: data, at: now }
    if (same || paused) return
    Vibration.vibrate(40)
    onCode(data)
  }
  return (
    <View style={styles.fill}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: qrOnly ? ['qr'] : [...PRODUCTS, 'qr'] }}
        onBarcodeScanned={read}
      />
      <View style={styles.aim} pointerEvents="none">
        <View style={[styles.frame, qrOnly && styles.square, { borderColor: c.mango }]} />
        <Text style={styles.hint}>{hint}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: 'hidden' },
  ask: { justifyContent: 'center', gap: 18, padding: 26 },
  askText: { fontFamily: font.text, fontSize: 17, textAlign: 'center' },
  aim: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 26 },
  frame: { width: 280, height: 170, borderRadius: 26, borderWidth: 4 },
  square: { width: 230, height: 230 },
  hint: {
    color: '#fff',
    fontFamily: font.medium,
    fontSize: 15,
    textAlign: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#0b0d1ccc',
  },
})
