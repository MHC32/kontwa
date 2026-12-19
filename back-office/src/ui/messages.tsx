import type { ReactNode } from 'react'

type MessageProps = { className?: string; children: ReactNode }

export function Alert({ className = '', children }: MessageProps) {
  return (
    <p role="alert" className={`rounded-[10px] bg-danger-soft px-4 py-3.5 font-semibold text-danger ${className}`}>
      {children}
    </p>
  )
}

export function Loading({ className = '', children }: MessageProps) {
  return (
    <p role="status" className={`text-muted ${className}`}>
      {children}
    </p>
  )
}

/** Nothing to show: why, and what to try. `action` is a way out, such as removing the filters. */
export function Empty({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mt-8 rounded-[14px] border-2 border-border border-dashed px-5 py-10 text-center">
      <p className="font-bold font-display text-xl">{title}</p>
      {children && <p className="mt-1 text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
