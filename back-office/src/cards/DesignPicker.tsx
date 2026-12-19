import { useId } from 'react'
import { DESIGNS, type DesignId } from './designs'

/** The collection, as small cards to choose from. */
export function DesignPicker({ legend, value, onChange }: { legend: string; value: DesignId; onChange: (id: DesignId) => void }) {
  const name = useId()
  return (
    <fieldset>
      <legend className="font-semibold">{legend}</legend>
      <div className="mt-2.5 grid grid-cols-4 gap-3">
        {DESIGNS.map((d) => (
          <label key={d.id} className="cursor-pointer text-center text-sm has-disabled:cursor-default">
            <input type="radio" name={name} value={d.id} checked={value === d.id} onChange={() => onChange(d.id)} className="peer sr-only" />
            <span
              style={{ backgroundColor: d.background }}
              className="block overflow-hidden rounded-[9px] outline-2 outline-transparent outline-offset-2 peer-checked:outline-strong peer-focus-visible:outline-link peer-focus-visible:outline-dashed"
            >
              <img src={d.art} alt="" className="block aspect-[1.586] w-full" />
            </span>
            <span className="mt-1.5 block text-muted peer-checked:font-bold peer-checked:text-text">{d.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
