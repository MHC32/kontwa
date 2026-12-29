import { useEffect, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, View } from 'react-native'
import { CARDS } from '../lib/cards'
import { useColors } from '../lib/theme'
import { Icon } from './Icon'
import { Sun } from './Sun'

const RIPPLES = [0, 850, 1700]

/**
 * The sun becomes a wave: the till waits for a card. Three rings leaving one after the other, and a card floating above.
 * `phone`: the till waits for the customer's phone (MonCash), a phone in the middle and no card.
 */
export function Wave({ phone = false }: { phone?: boolean }) {
  const c = useColors()
  const rings = useRef(RIPPLES.map(() => new Animated.Value(0))).current
  const float = useRef(new Animated.Value(0)).current
  useEffect(() => {
    let stopped = false
    const curve = Easing.bezier(0.2, 0.7, 0.3, 1)
    const loops = rings.map((ring) => Animated.loop(Animated.timing(ring, { toValue: 1, duration: 2600, easing: curve, useNativeDriver: true })))
    const half = (toValue: number) => Animated.timing(float, { toValue, duration: 1600, easing: Easing.inOut(Easing.ease), useNativeDriver: true })
    const hover = Animated.loop(Animated.sequence([half(1), half(0)]))
    const timers: ReturnType<typeof setTimeout>[] = []
    AccessibilityInfo.isReduceMotionEnabled().then((still) => {
      if (still || stopped) return
      loops.forEach((loop, i) => {
        timers.push(setTimeout(() => loop.start(), RIPPLES[i]))
      })
      hover.start()
    })
    return () => {
      stopped = true
      timers.forEach(clearTimeout)
      for (const loop of [...loops, hover]) loop.stop()
    }
  }, [rings, float])

  return (
    <View style={styles.wave}>
      {rings.map((ring, i) => (
        <Animated.View
          key={RIPPLES[i]}
          style={[
            StyleSheet.absoluteFill,
            styles.ring,
            {
              borderColor: c.strong,
              // Nothing before it starts, as the prototype's delayed rings.
              opacity: ring.interpolate({ inputRange: [0, 0.001, 1], outputRange: [0, 0.75, 0] }),
              transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) }],
            },
          ]}
        />
      ))}
      <View style={[styles.core, { backgroundColor: phone ? c.wall : c.mango, boxShadow: `0 0 0 14px ${c.mango}4d` }]}>
        {phone ? <Icon name="phone" color={c.onWall} size={58} /> : <Sun size={70} color={c.onMango} spin />}
      </View>
      {!phone && (
        <Animated.View
          style={[
            styles.float,
            { transform: [{ translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, 10] }) }, { rotate: '-13deg' }] },
          ]}
        >
          <Image source={CARDS.soley.art} style={[styles.card, { backgroundColor: CARDS.soley.background }]} />
        </Animated.View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  wave: { width: 280, height: 280, marginTop: 26, marginBottom: 10, alignItems: 'center', justifyContent: 'center' },
  ring: { borderRadius: 140, borderWidth: 2 },
  core: { width: 132, height: 132, borderRadius: 66, alignItems: 'center', justifyContent: 'center' },
  float: { position: 'absolute', top: 4, right: 2, borderRadius: 12, boxShadow: '0 18px 28px -16px #1a1c38' },
  card: { width: 118, height: 118 / 1.586, borderRadius: 12 },
})
