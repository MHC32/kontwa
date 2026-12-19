import auvan from '../assets/cards/auvan.svg'
import bannann from '../assets/cards/bannann.svg'
import gwoK from '../assets/cards/gwo-k.svg'
import lanme from '../assets/cards/lanme.svg'
import madras from '../assets/cards/madras.svg'
import panyen from '../assets/cards/panyen.svg'
import soley from '../assets/cards/soley.svg'
import taptap from '../assets/cards/taptap.svg'

/**
 * The card collection: one motif each, drawn from Haitian shops and streets. The same SVG goes on the screen and to the printer.
 * Colours are fixed, unlike the rest of the back-office: a printed card does not follow the palette or the dark mode.
 */
export const DESIGNS = [
  { id: 'soley', name: 'Solèy', art: soley, background: '#ffcb47', ink: '#4a1c2c', chip: '#fff3d1' },
  { id: 'auvan', name: 'Auvan', art: auvan, background: '#35409c', ink: '#ffffff', chip: '#ffb59e' },
  { id: 'gwo-k', name: 'Gwo K', art: gwoK, background: '#eef0ff', ink: '#2b3060', chip: '#ff8f70' },
  { id: 'panyen', name: 'Panyen', art: panyen, background: '#0d6b68', ink: '#ffffff', chip: '#ffd9a8' },
  { id: 'madras', name: 'Madras', art: madras, background: '#2a2163', ink: '#ffffff', chip: '#ffc94d' },
  { id: 'taptap', name: 'Taptap', art: taptap, background: '#2b1f63', ink: '#ffffff', chip: '#ffc94d' },
  { id: 'lanme', name: 'Lanmè', art: lanme, background: '#d5e9ff', ink: '#133a6b', chip: '#ff8f70' },
  { id: 'bannann', name: 'Bannann', art: bannann, background: '#0f5c44', ink: '#ffffff', chip: '#f7b7a3' },
] as const

export type DesignId = (typeof DESIGNS)[number]['id']
export const DEFAULT_DESIGN: DesignId = 'soley'

export const designOf = (id: DesignId) => DESIGNS.find((d) => d.id === id) ?? DESIGNS[0]
