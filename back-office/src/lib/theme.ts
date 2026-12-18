import { useState } from 'react'

export type Theme = 'light' | 'dark'

/** The theme was applied before the first paint (index.html); this keeps it in sync when the user switches. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))
  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('kontwa-theme', next)
    setTheme(next)
  }
  return { theme, toggle }
}
