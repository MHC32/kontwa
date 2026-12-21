import { type Href, router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { font, useColors } from '../lib/theme'
import { Icon, type IconName } from './Icon'

const PLACES = [
  { name: 'Accueil', icon: 'home', href: '/client' },
  { name: 'Payer', icon: 'nfc', href: '/client/payer' },
  { name: 'Achats', icon: 'list', href: '/client/achats' },
  { name: 'Moi', icon: 'user', href: '/client/moi' },
] satisfies Array<{ name: string; icon: IconName; href: Href }>
export type Place = (typeof PLACES)[number]['name']

/** The customer's four places, at the bottom under the thumb. Only the one they are in shows its name. */
export function PillNav({ on }: { on: Place }) {
  const c = useColors()
  return (
    <SafeAreaView edges={['bottom']} style={styles.foot} pointerEvents="box-none">
      <View style={[styles.pill, { backgroundColor: c.slot }]} accessibilityRole="tablist">
        {PLACES.map(({ name, icon, href }) => {
          const here = name === on
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityLabel={name}
              accessibilityState={{ selected: here }}
              onPress={() => !here && router.replace(href)}
              style={[styles.place, here && { backgroundColor: c.wall }]}
            >
              <Icon name={icon} color={here ? c.onWall : '#c9cff5'} />
              {here && <Text style={[styles.name, { color: c.onWall }]}>{name}</Text>}
            </Pressable>
          )
        })}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  foot: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  pill: {
    marginHorizontal: 18,
    marginBottom: 18,
    height: 66,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    boxShadow: '0 18px 30px -14px #1d2040a0',
  },
  place: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, paddingHorizontal: 15, borderRadius: 17 },
  name: { fontFamily: font.bold, fontSize: 15.2 },
})
