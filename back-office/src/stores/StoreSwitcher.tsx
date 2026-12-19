import { Check, ChevronsUpDown } from 'lucide-react'
import { useId, useState } from 'react'
import type { Me } from '../auth/session'
import { imageUrl } from '../lib/image'
import { StoreLogo } from '../ui/pictures'
import { useOpenStore } from './stores'

/** The sign above the door. With several shops, it opens the list of the others. */
export function StoreSwitcher({ me, size }: { me: Me; size: 'normal' | 'small' }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const openStore = useOpenStore()
  const { store, stores } = me
  const sign = (
    <>
      <StoreLogo name={store.name} src={imageUrl(store.logoId)} size={size} />
      <span className="min-w-0 flex-1 text-left">
        <span className={`block font-bold font-display leading-tight ${size === 'normal' ? 'text-[1.2rem]' : 'truncate text-lg'}`}>{store.name}</span>
        {size === 'normal' && store.address && <span className="block truncate text-on-soft text-sm">{store.address.split(',')[0]}</span>}
      </span>
    </>
  )
  if (stores.length < 2) return <div className="flex min-w-0 items-center gap-3">{sign}</div>
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes the list from any of its buttons
    <div className="min-w-0 flex-1" onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        className="-m-1.5 flex w-[calc(100%+.75rem)] items-center gap-3 rounded-[14px] p-1.5 hover:bg-wall-deep"
      >
        {sign}
        <ChevronsUpDown className="size-5 shrink-0 text-on-soft" aria-hidden="true" />
        <span className="sr-only">Changer de magasin</span>
      </button>
      <ul id={listId} hidden={!open} className="mt-3 flex flex-col gap-1 rounded-[14px] bg-surface p-1.5 text-text">
        {stores.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-current={s.id === store.id || undefined}
              onClick={() => {
                setOpen(false)
                if (s.id !== store.id) openStore(s.id)
              }}
              className="flex w-full items-center gap-2.5 rounded-[10px] p-2 text-left font-semibold hover:bg-wall hover:text-on-wall"
            >
              <StoreLogo name={s.name} src={imageUrl(s.logoId)} size="small" />
              <span className="min-w-0 flex-1 leading-tight">{s.name}</span>
              {s.id === store.id && <Check className="size-5 shrink-0" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
