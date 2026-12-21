import { useSyncExternalStore } from 'react'

// The playhead moves several times a second. It lives outside React state so
// only what reads it re-renders, and only when what it reads from it changes.
export function createPlayhead() {
  let ms: number | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => ms,
    set(next: number | null) {
      if (next === ms) return
      ms = next
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
export type Playhead = ReturnType<typeof createPlayhead>

/** Re-renders only when `select` answers differently; it must return a primitive. */
export function usePlayhead<T extends string | number | boolean | null>(
  playhead: Playhead,
  select: (ms: number | null) => T,
): T {
  return useSyncExternalStore(playhead.subscribe, () => select(playhead.get()))
}
