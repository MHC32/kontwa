import Svg, { Path } from 'react-native-svg'
import { useColors } from '../lib/theme'

/** The striped awning over a shop door: the mark of every Kontwa screen that belongs to a shop. */
export function Awning({ height = 42 }: { height?: number }) {
  const c = useColors()
  return (
    <Svg width="100%" height={height} viewBox="0 0 384 46" preserveAspectRatio="none" accessible={false}>
      {[0, 48, 96, 144, 192, 240, 288, 336].map((x) => (
        <Path key={x} d={`M${x} 0h48v22a24 24 0 0 1-48 0z`} fill={x % 96 ? c.wallDeep : c.mango} />
      ))}
    </Svg>
  )
}
