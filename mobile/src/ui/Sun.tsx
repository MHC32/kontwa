import { useEffect, useRef } from 'react'
import { AccessibilityInfo, Animated, Easing, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

const RAYS = 'M24 4v7M24 37v7M4 24h7M37 24h7M9.9 9.9l5 5M33.1 33.1l5 5M38.1 9.9l-5 5M14.9 33.1l-5 5'

/** The Kontwa sun. It stands for Kontwa only: a shop shows its own logo. `spin`: its rays turn, once in 26 s. */
export function Sun({ size = 48, color, spin = false }: { size?: number; color: string; spin?: boolean }) {
  const turn = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (!spin) return
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 26_000, easing: Easing.linear, useNativeDriver: true }))
    // Someone who asked the phone for less motion gets a still sun.
    AccessibilityInfo.isReduceMotionEnabled().then((still) => still || loop.start())
    return () => loop.stop()
  }, [spin, turn])
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })

  return (
    <View style={{ width: size, height: size }} accessible accessibilityLabel="Kontwa">
      <Animated.View style={{ position: 'absolute', transform: [{ rotate }] }}>
        <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
          <Path d={RAYS} stroke={color} strokeWidth={4} strokeLinecap="round" />
        </Svg>
      </Animated.View>
      <Svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ position: 'absolute' }}>
        <Path d="M14 25a10 10 0 0 1 20 0zM14 30h20" fill={color} stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      </Svg>
    </View>
  )
}
