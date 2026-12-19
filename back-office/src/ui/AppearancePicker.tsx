import { MODES, type Mode, PALETTES, type Palette, setLook, useLook } from '../lib/look'
import { Segmented } from './Segmented'

const entries = <K extends string>(labels: Record<K, string>) => (Object.keys(labels) as K[]).map((id) => ({ id, label: labels[id] }))

/** Each colour shows its light and its dark side, so nobody has to try them all. */
export function AppearancePicker() {
  const { palette, mode } = useLook()
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
        <legend className="mb-3 font-semibold text-sm">Couleur</legend>
        {entries<Palette>(PALETTES).map(({ id, label }) => (
          <label
            key={id}
            className="cursor-pointer rounded-[14px] bg-surface p-2.5 text-center font-semibold text-[15px] ring-1 ring-border hover:ring-strong has-focus-visible:outline-3 has-focus-visible:outline-strong has-focus-visible:outline-offset-4 has-checked:ring-3 has-checked:ring-strong"
          >
            <input type="radio" name="palette" checked={palette === id} onChange={() => setLook({ palette: id })} className="sr-only" />
            <span aria-hidden="true" className="mb-2 grid grid-cols-2 overflow-hidden rounded-[9px]">
              <Preview palette={id} theme="light" />
              <Preview palette={id} theme="dark" />
            </span>
            {label}
          </label>
        ))}
      </fieldset>
      <div>
        <p aria-hidden="true" className="mb-3 font-semibold text-sm">
          Mode
        </p>
        <Segmented<Mode> legend="Mode" options={entries<Mode>(MODES)} value={mode} onChange={(next) => setLook({ mode: next })} />
      </div>
    </div>
  )
}

/** The data attributes apply the palette to this corner of the page only. */
function Preview({ palette, theme }: { palette: Palette; theme: 'light' | 'dark' }) {
  return (
    <span data-palette={palette} data-theme={theme} className="flex h-16 items-end gap-1 bg-bg pr-1.5">
      <span className="h-full w-2 bg-wall" />
      <span className="h-[45%] flex-1 rounded-t-sm bg-bar" />
      <span className="h-3/4 flex-1 rounded-t-sm bg-accent" />
      <span className="h-[58%] flex-1 rounded-t-sm bg-bar" />
    </span>
  )
}
