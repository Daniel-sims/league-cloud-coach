import { useCallback, useLayoutEffect, useState } from 'react'

export type Theme = 'light' | 'dark'
// Only a theme picked in Settings is stored; otherwise the app is dark. The older
// 'league-cloud-coach-theme' key was written on every visit, so its 'light' was
// usually the old default rather than a choice, and it is ignored.
const storageKey = 'league-cloud-coach-theme-choice'
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      return localStorage.getItem(storageKey) === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const setTheme = useCallback((next: Theme) => {
    setThemeState(next)
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      /* Theme still works without browser storage. */
    }
  }, [])
  return [theme, setTheme] as const
}
