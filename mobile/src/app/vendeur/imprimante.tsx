import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { formatAmount } from '../../../../shared/money'
import { changePrinterSettings, choosePrinter, pairedPrinters, printPaper, usePrinter } from '../../lib/printer'
import { paperLines } from '../../lib/receipt'
import { type DrawerMoment, MAX_COPIES, type SavedPrinter } from '../../lib/saved'
import { useSession } from '../../lib/session'
import { font, useColors } from '../../lib/theme'
import { Awning } from '../../ui/Awning'
import { Icon } from '../../ui/Icon'
import { Switch } from '../../ui/Switch'
import { Title } from '../../ui/Title'

// Screen 27: the refund box is kept for the day the till refunds; today refunds are made in the back-office, without a drawer.
const MOMENTS: Array<[DrawerMoment, string]> = [
  ['sale', 'Après une vente en espèces'],
  ['refund', 'Après un remboursement en espèces'],
  ['shift', "À l'ouverture et à la fermeture de la caisse"],
  ['move', "À chaque entrée ou sortie d'argent"],
]

/** Screens 14 and 27. This phone's printer and how it prints. Pairing is done once, in Android's Bluetooth settings; here one is chosen and tried. */
export default function PrinterScreen() {
  const c = useColors()
  const { till, shift } = useSession()
  const { printer, connected, settings } = usePrinter()
  const paired = useQuery({ queryKey: ['paired-printers'], queryFn: pairedPrinters, retry: false, gcTime: 0 })
  const choose = useMutation({ mutationFn: (chosen: SavedPrinter) => choosePrinter(chosen) })
  const test = useMutation({
    mutationFn: () => {
      const now = new Date().toISOString()
      const items = [{ lineId: 1, name: 'Essai : é è à ç ô É È À', quantity: 1, lineTotalCents: 0 }]
      const sale = { id: 0, code: null, createdAt: now, totalCents: 0, changeCents: 0, items, payments: [] }
      const paper = paperLines(sale, till!.name, till!.address, shift!.seller.fullName.trim().split(/\s+/)[0] ?? '', 'L’imprimante est prête')
      return printPaper({ ...paper, total: formatAmount(0) }, till!.logoId)
    },
  })
  const { refetch } = paired
  useEffect(() => {
    // Back from Android's Bluetooth settings: the new printer is there.
    const back = AppState.addEventListener('change', (now) => now === 'active' && refetch())
    return () => back.remove()
  }, [refetch])
  const error = choose.error ?? test.error ?? paired.error
  const pick = (chosen: SavedPrinter) => {
    test.reset()
    choose.mutate(chosen)
  }
  const others = paired.data?.filter((p) => p.address !== printer?.address)

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.bg }]}>
      <Title text="Imprimante" />
      <ScrollView contentContainerStyle={styles.body}>
        {printer && (
          <View style={[styles.prn, { backgroundColor: c.wall }]}>
            <View style={styles.awning}>
              <Awning height={18} />
            </View>
            <View style={styles.who}>
              <View style={[styles.round, { backgroundColor: c.surface }]}>
                <Icon name="printer" color={c.text} />
              </View>
              <View style={styles.fill}>
                <Text style={[styles.name, { color: c.onWall }]} numberOfLines={1}>
                  {printer.name}
                </Text>
                <View style={styles.state}>
                  <View style={[styles.dot, { backgroundColor: connected ? '#3fb27f' : c.wallDeep }]} />
                  <Text style={[styles.stateText, { color: c.onWall }]}>{connected ? 'Connectée, Bluetooth' : 'Se connecte au prochain reçu'}</Text>
                </View>
              </View>
            </View>
            <Pressable
              onPress={() => test.mutate()}
              disabled={test.isPending}
              accessibilityRole="button"
              accessibilityState={{ busy: test.isPending }}
              style={({ pressed }) => [
                styles.try,
                { backgroundColor: c.surface, opacity: test.isPending ? 0.6 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
              ]}
            >
              <Icon name="printer" color={c.text} />
              <Text style={[styles.tryText, { color: c.text }]}>{test.isPending ? 'Impression…' : 'Imprimer un essai'}</Text>
            </Pressable>
          </View>
        )}
        {error && (
          <Text accessibilityRole="alert" style={[styles.error, { color: c.danger }]}>
            {error.message}
          </Text>
        )}

        <View style={[styles.set, { backgroundColor: c.surface }]}>
          <Setting label="Papier" hint="La largeur du rouleau">
            <View style={[styles.mini, { backgroundColor: c.bg }]}>
              {(['58mm', '80mm'] as const).map((width) => {
                const on = settings.paper === width
                return (
                  <Pressable
                    key={width}
                    onPress={() => changePrinterSettings({ paper: width })}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={[styles.miniButton, on && { backgroundColor: c.strong }]}
                  >
                    <Text style={[styles.miniText, { color: on ? c.onStrong : c.muted }]}>{width.replace('mm', ' mm')}</Text>
                  </Pressable>
                )
              })}
            </View>
          </Setting>
          <Setting label="Après chaque vente" hint="Le reçu sort tout seul" last>
            <Switch label="Après chaque vente" on={settings.auto} onChange={(auto) => changePrinterSettings({ auto })} />
          </Setting>
        </View>

        <Text style={[styles.other, { color: c.muted }]}>Le tiroir s'ouvre tout seul…</Text>
        <View style={[styles.checks, { backgroundColor: c.surface }]}>
          {MOMENTS.map(([moment, label], i) => (
            <Tick
              key={moment}
              label={label}
              on={settings.drawer[moment]}
              last={i === MOMENTS.length - 1}
              onChange={(on) => changePrinterSettings({ drawer: { ...settings.drawer, [moment]: on } })}
            />
          ))}
        </View>

        <View style={[styles.set, styles.copiesCard, { backgroundColor: c.surface }]}>
          <Setting label="Copies" hint="Une pour le client, une pour vous" last>
            <View style={styles.step}>
              <Step sign="−" label="Moins" disabled={settings.copies <= 1} onPress={() => changePrinterSettings({ copies: settings.copies - 1 })} />
              <Text style={[styles.copies, { color: c.text }]} accessibilityLabel={`${settings.copies} copie${settings.copies > 1 ? 's' : ''}`}>
                {settings.copies}
              </Text>
              <Step
                sign="+"
                label="Plus"
                disabled={settings.copies >= MAX_COPIES}
                onPress={() => changePrinterSettings({ copies: settings.copies + 1 })}
              />
            </View>
          </Setting>
        </View>

        <Text style={[styles.other, { color: c.muted }]}>{printer ? 'Autres appareils Bluetooth' : 'Appareils Bluetooth'}</Text>
        {others?.map((p) => (
          <Pressable
            key={p.address}
            accessibilityRole="button"
            accessibilityLabel={`Utiliser ${p.name}`}
            disabled={choose.isPending}
            onPress={() => pick(p)}
            style={[styles.dev, { backgroundColor: c.surface, opacity: choose.isPending ? 0.6 : 1 }]}
          >
            <Icon name="printer" color={c.text} />
            <Text style={[styles.devName, { color: c.text }]} numberOfLines={1}>
              {p.name}
            </Text>
            <Text style={[styles.use, { color: c.strong }]}>
              {choose.isPending && choose.variables?.address === p.address ? 'Connexion…' : 'Utiliser'}
            </Text>
          </Pressable>
        ))}
        {others?.length === 0 && (
          <Text style={[styles.help, { color: c.muted }]}>
            Allumez l’imprimante et associez-la dans les réglages Bluetooth du téléphone. Son code est souvent 0000 ou 1234.
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS')}
          style={[styles.dev, styles.center, { backgroundColor: c.surface }]}
        >
          <Text style={[styles.devName, styles.centerText, { color: c.strong }]}>Ouvrir les réglages Bluetooth</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  )
}

/** A line of the prototype's `.set` card: what it is, a hint under it, the control on the right. */
function Setting({ label, hint, last = false, children }: { label: string; hint: string; last?: boolean; children: ReactNode }) {
  const c = useColors()
  return (
    <View style={[styles.setting, !last && { borderBottomWidth: 1.5, borderColor: c.line }]}>
      <View style={styles.fill}>
        <Text style={[styles.label, { color: c.text }]}>{label}</Text>
        <Text style={[styles.hint, { color: c.muted }]}>{hint}</Text>
      </View>
      {children}
    </View>
  )
}

/** A line of the prototype's `.k-checks` card: a box ticked or not, and what it means. */
function Tick({ label, on, last, onChange }: { label: string; on: boolean; last: boolean; onChange: (on: boolean) => void }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => onChange(!on)}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      style={[styles.tick, !last && { borderBottomWidth: 1.5, borderColor: c.line }]}
    >
      <View style={[styles.box, on ? { backgroundColor: c.strong, borderColor: c.strong } : { borderColor: c.line }]}>
        {on && <Icon name="check" color={c.onStrong} size={16} weight={3} />}
      </View>
      <Text style={[styles.tickText, { color: c.text }]}>{label}</Text>
    </Pressable>
  )
}

function Step({ sign, label, disabled, onPress }: { sign: string; label: string; disabled: boolean; onPress: () => void }) {
  const c = useColors()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.stepButton, { backgroundColor: c.bg }]}
    >
      <Text style={[styles.stepSign, { color: c.text }]}>{sign}</Text>
    </Pressable>
  )
}

// Sizes from the prototype's CSS (16 px base, body line height 1.45).
const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  body: { paddingBottom: 20 },
  prn: { marginTop: 12, marginHorizontal: 18, padding: 16, borderRadius: 26, overflow: 'hidden' },
  awning: { position: 'absolute', top: 0, left: 0, right: 0 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  round: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: font.display, fontSize: 18.4, lineHeight: 26.7, letterSpacing: -0.28 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  stateText: { fontFamily: font.text, fontSize: 14.1, lineHeight: 20.4 },
  try: { marginTop: 14, height: 48, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  tryText: { fontFamily: font.bold, fontSize: 16 },
  error: { fontFamily: font.text, fontSize: 15, lineHeight: 21, marginTop: 10, marginHorizontal: 22 },
  set: { marginTop: 10, marginHorizontal: 18, paddingVertical: 4, paddingHorizontal: 14, borderRadius: 22 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  label: { fontFamily: font.medium, fontSize: 15.4, lineHeight: 22.3 },
  hint: { fontFamily: font.text, fontSize: 13.1, lineHeight: 23.2 },
  // The CSS margins of `.other` and `.k-checks` fold into one of 8 px; here they add up.
  checks: { marginTop: 2, marginHorizontal: 18, paddingVertical: 2, paddingHorizontal: 14, borderRadius: 22 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  box: { width: 24, height: 24, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  tickText: { flex: 1, fontFamily: font.medium, fontSize: 14.9, lineHeight: 21.6 },
  copiesCard: { marginTop: 10 },
  mini: { flexDirection: 'row', padding: 3, borderRadius: 13 },
  miniButton: { height: 32, paddingHorizontal: 11, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  miniText: { fontFamily: font.bold, fontSize: 13.8 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepButton: { width: 32, height: 32, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  stepSign: { fontFamily: font.display, fontSize: 17.6 },
  copies: { minWidth: 14, textAlign: 'center', fontFamily: font.medium, fontSize: 15.4, fontVariant: ['tabular-nums'] },
  other: { marginTop: 14, marginHorizontal: 22, marginBottom: 6, fontFamily: font.medium, fontSize: 14.4, lineHeight: 20.9 },
  dev: {
    marginHorizontal: 18,
    marginBottom: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  devName: { flex: 1, fontFamily: font.medium, fontSize: 16, lineHeight: 23.2 },
  use: { fontFamily: font.bold, fontSize: 14.4 },
  center: { justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  help: { fontFamily: font.text, fontSize: 14.4, lineHeight: 20.9, marginHorizontal: 22, marginBottom: 8 },
})
