import { useCallback, useEffect, useRef, useState } from 'react'
import type { LeagueRepository, LiveGame } from './league-repository'
import { gamesFor, type Game, type LeagueProfile } from './league'

export type OwnGame = Game & { profileId: string }

// Every saved account's games, merged: a matchup is yours whichever account played it.
export function useOwnGames(league: LeagueRepository) {
  const [profiles, setProfiles] = useState<LeagueProfile[]>([])
  const [games, setGames] = useState<OwnGame[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    const merge = (rows: { profile: LeagueProfile; matches: Parameters<typeof gamesFor>[0] }[]) => {
      const seen = new Set<string>()
      return rows
        .flatMap(({ profile, matches }) =>
          gamesFor(matches, profile.puuid).map((g) => ({ ...g, profileId: profile.id })),
        )
        .sort((a, b) => b.gameCreation - a.gameCreation)
        .filter((g) => !seen.has(g.id) && Boolean(seen.add(g.id)))
    }
    league
      .profiles()
      .then(async (list) => {
        if (!active) return
        setProfiles(list)
        // What this browser already holds first, then the server's changes.
        const stored = await Promise.all(
          list.map(async (profile) => ({
            profile,
            matches: (await league.storedMatches?.(profile.id).catch(() => null)) ?? [],
          })),
        )
        if (active && stored.some((s) => s.matches.length)) setGames(merge(stored))
        const fresh = await Promise.all(
          list.map(async (profile) => ({ profile, matches: await league.matches(profile.id) })),
        )
        if (active) setGames(merge(fresh))
      })
      .catch((e: Error) => active && setError(e.message))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [league, version])
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { profiles, games, loading, error, reload }
}

export type Live = Extract<LiveGame, { inGame: true }> & { profileId: string }

// Checks every saved account for a game in progress: on opening the page, every
// minute while it's visible (or always, with `background`, for a page left open
// behind the game), and when you come back to the tab.
export function useLiveGame(
  league: LeagueRepository,
  profiles: LeagueProfile[],
  { background = false }: { background?: boolean } = {},
) {
  const [game, setGame] = useState<Live | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  // Completed checks, so a caller can tell "no game" from "not checked yet".
  const [checks, setChecks] = useState(0)
  const alive = useRef(true)
  const ids = profiles.map((p) => p.id).join(',')
  const check = useCallback(async () => {
    if (!league.liveGame || !ids) return
    setChecking(true)
    const results = await Promise.allSettled(
      ids.split(',').map(async (id) => ({ id, game: await league.liveGame!(id) })),
    )
    if (!alive.current) return
    const found = results.flatMap((r) =>
      r.status === 'fulfilled' && r.value.game.inGame
        ? [{ ...r.value.game, profileId: r.value.id }]
        : [],
    )[0]
    const failed = results.find((r) => r.status === 'rejected')
    setGame(found ?? null)
    setError(
      !found && failed?.status === 'rejected'
        ? ((failed.reason as Error)?.message ?? 'Riot didn’t answer.')
        : '',
    )
    setChecking(false)
    setChecks((n) => n + 1)
  }, [league, ids])
  useEffect(() => {
    alive.current = true
    void check()
    const timer = window.setInterval(() => {
      if (background || document.visibilityState === 'visible') void check()
    }, 60000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive.current = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check, background])
  return { game, checking, error, check, checks }
}
