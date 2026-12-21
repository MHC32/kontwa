import Svg, { Path } from 'react-native-svg'

/** The Kontwa sun. It stands for Kontwa only: a shop shows its own logo. */
export function Sun({ size = 48, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none" accessibilityLabel="Kontwa">
      <Path
        d="M24 4v7M24 37v7M4 24h7M37 24h7M9.9 9.9l5 5M33.1 33.1l5 5M38.1 9.9l-5 5M14.9 33.1l-5 5"
        stroke={color}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <Path d="M14 25a10 10 0 0 1 20 0zM14 30h20" fill={color} stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  )
}
