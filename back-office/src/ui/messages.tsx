import type { ReactNode } from 'react'

type MessageProps = { className?: string; children: ReactNode }

export function Alert({ className = '', children }: MessageProps) {
  return (
    <p role="alert" className={`rounded-[10px] bg-danger-soft p-4 font-medium text-danger text-sm ${className}`}>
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

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-[14px] border-2 border-border border-dashed px-6 py-14 text-center text-muted">{children}</p>
}
