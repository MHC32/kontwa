import Svg, { Path, Rect } from 'react-native-svg'
import { encode } from 'uqr'

const INK = '#1d2040'
const FINDER = 7
/** A dot with round corners, drawn from its left side. */
const dot = (x: number, y: number) => `M${x} ${y + 0.3}a.3.3 0 0 1 .3-.3h.4a.3.3 0 0 1 .3.3v.4a.3.3 0 0 1-.3.3h-.4a.3.3 0 0 1-.3-.3z`

/** Always dark on white, in dark mode too: some readers do not see the reverse. */
export function QrCode({ text, size, label }: { text: string; size: number; label: string }) {
  const { data, size: side } = encode(text, { ecc: 'M', border: 0 })
  const corners = [
    [0, 0],
    [side - FINDER, 0],
    [0, side - FINDER],
  ] as const
  const inCorner = (x: number, y: number) => corners.some(([cx, cy]) => x >= cx && x < cx + FINDER && y >= cy && y < cy + FINDER)
  const dots = data.flatMap((row, y) => row.flatMap((on, x) => (on && !inCorner(x, y) ? [dot(x, y)] : []))).join('')
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${side} ${side}`} accessibilityLabel={label} accessible>
      <Path d={dots} fill={INK} />
      {corners.map(([x, y]) => [
        <Rect key={`${x}.${y}.a`} x={x} y={y} width={7} height={7} rx={1.6} fill={INK} />,
        <Rect key={`${x}.${y}.b`} x={x + 1} y={y + 1} width={5} height={5} rx={1} fill="#fff" />,
        <Rect key={`${x}.${y}.c`} x={x + 2} y={y + 2} width={3} height={3} rx={0.6} fill={INK} />,
      ])}
    </Svg>
  )
}
