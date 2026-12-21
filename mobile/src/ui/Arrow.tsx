import Svg, { Path } from 'react-native-svg'

/** The "go on" arrow of the prototype's round buttons. */
export function Arrow({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
      <Path d="M5 12h14M13 6l6 6-6 6" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}
