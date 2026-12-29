import { useColorScheme } from 'react-native'

/** Aube, the first of the five Kontwa palettes, light and dark. The other four come with the settings. */
const light = {
  wall: '#d3daf8',
  wallDeep: '#c2cbf3',
  onWall: '#2b3060',
  strong: '#5560b0',
  onStrong: '#ffffff',
  mango: '#ffb59e',
  onMango: '#4a1f14',
  bg: '#f7f8fe',
  surface: '#ffffff',
  text: '#2b3060',
  muted: '#646a93',
  line: '#e1e5f6',
  tint: '#ffe3da',
  onTint: '#7a3521',
  slot: '#2b3060',
  danger: '#b3261e',
  // Money received, on screen 19.
  ok: '#2f8f63',
  // The soft light behind the first screen: three blurred discs, no shadows.
  halo1: '#c3cdf7',
  halo2: '#e6daf3',
  halo3: '#ffd9cb',
}
const dark: typeof light = {
  ...light,
  wall: '#272c52',
  wallDeep: '#333966',
  onWall: '#eceeff',
  strong: '#8c97e6',
  onStrong: '#14172b',
  bg: '#161930',
  surface: '#202441',
  text: '#eceeff',
  muted: '#a3a9d0',
  line: '#343a62',
  tint: '#4a3346',
  onTint: '#ffd0c0',
  slot: '#0b0d1c',
  danger: '#ffb4ab',
  ok: '#7fd8a8',
  halo1: '#2a3170',
  halo2: '#3a305c',
  halo3: '#6b4358',
}
export type Colors = typeof light

export const useColors = (): Colors => (useColorScheme() === 'dark' ? dark : light)

/** The names useFonts loads them under, in _layout. */
export const font = {
  display: 'Gabarito_700Bold',
  text: 'Figtree_400Regular',
  medium: 'Figtree_600SemiBold',
  bold: 'Figtree_700Bold',
  // The receipt: a till's paper is monospaced.
  mono: 'SometypeMono_400Regular',
  monoBold: 'SometypeMono_700Bold',
}
