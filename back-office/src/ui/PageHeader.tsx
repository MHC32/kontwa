import type { ReactNode } from 'react'
import { useTitle } from '../lib/title'

/** The top of every screen: its name, its one main action, and a sentence that says how things stand. */
export function PageHeader({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  useTitle(title)
  return (
    <header>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[clamp(2rem,3.3vw,2.9rem)] leading-[1.1]">{title}</h1>
        {action}
      </div>
      {children && <p className="mt-2.5 max-w-[80ch] text-pretty text-[17px] text-muted [&_strong]:text-text">{children}</p>}
    </header>
  )
}
