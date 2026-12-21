import { StyleSheet, useWindowDimensions } from 'react-native'
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg'
import { useColors } from '../lib/theme'

// The prototype blurs three discs by 46 px. React Native has no blur: each disc is a radial gradient that fades
// over the same 46 px, which reads the same.
const BLUR = 46

/** The soft light behind a screen: the softness comes from light, not from shadows. */
export function Halo() {
  const c = useColors()
  const { width, height } = useWindowDimensions()
  // Centre and radius of each disc, placed as in the prototype: top left, right side, bottom.
  const discs = [
    { id: 'a', color: c.halo1, cx: -120 + 165, cy: -90 + 165, r: 165 },
    { id: 'b', color: c.halo2, cx: width + 130 - 150, cy: 170 + 150, r: 150 },
    { id: 'c', color: c.halo3, cx: -40 + 170, cy: height, r: 170 },
  ]
  return (
    <Svg style={StyleSheet.absoluteFill} width={width} height={height} pointerEvents="none">
      <Defs>
        {discs.map((d) => (
          <RadialGradient key={d.id} id={d.id}>
            <Stop offset="0" stopColor={d.color} stopOpacity={0.95} />
            <Stop offset={String((d.r - BLUR) / (d.r + BLUR))} stopColor={d.color} stopOpacity={0.85} />
            <Stop offset="1" stopColor={d.color} stopOpacity={0} />
          </RadialGradient>
        ))}
      </Defs>
      {discs.map((d) => (
        <Circle key={d.id} cx={d.cx} cy={d.cy} r={d.r + BLUR} fill={`url(#${d.id})`} />
      ))}
    </Svg>
  )
}
