import { useId } from 'react'

const COLORS = {
  Corail: '#f4a08c',
  Mangue: '#f8b347',
  Citron: '#f2d95c',
  Feuille: '#9fcf8a',
  Menthe: '#7fd3ce',
  Ciel: '#93bdf0',
  Lavande: '#b9a7ea',
  Rose: '#eda0c4',
}

/** A colour told apart at a glance on the till. Radio buttons underneath, each with its name. */
export function ColorPicker({ legend, value, onChange }: { legend: string; value: string | null; onChange: (color: string | null) => void }) {
  const name = useId()
  return (
    <fieldset>
      <legend className="font-semibold">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {[['Aucune', null] as const, ...Object.entries(COLORS)].map(([label, color]) => (
          <label
            key={label}
            title={label}
            style={{ backgroundColor: color ?? undefined }}
            className="relative size-10 cursor-pointer rounded-[10px] border-2 border-border has-checked:border-text has-checked:ring-2 has-checked:ring-text has-checked:ring-offset-2 has-checked:ring-offset-surface has-focus-visible:outline-3 has-focus-visible:outline-strong"
          >
            <input type="radio" name={name} checked={value === color} onChange={() => onChange(color)} className="sr-only" />
            <span className="sr-only">{label}</span>
            {color === null && (
              <span aria-hidden="true" className="absolute inset-0 grid place-items-center text-muted">
                ∅
              </span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
