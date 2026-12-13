import { expect, it } from 'vitest'
import { gamesFor } from './league'
import {
  averageFocus,
  deeperPrompt,
  findPlayedGame,
  liveGameOver,
  matchSnapshot,
  phaseOf,
  sameLiveGame,
  stopReason,
  type GameSnapshot,
  type PlayGame,
  type SessionDraft,
} from './play'
import { match } from '../test/league-fixture'

const draft = (patch: Partial<SessionDraft>): SessionDraft => ({
  status: 'active',
  plannedGames: 2,
  games: [],
  closing: {},
  ...patch,
})
const game = (patch: Partial<PlayGame> = {}): PlayGame => ({
  id: 'g',
  startedAt: '2026-11-10T00:00:00Z',
  ...patch,
})
const snap = (patch: Partial<GameSnapshot> = {}): GameSnapshot => ({
  ...matchSnapshot(gamesFor([match('EUW1_1')], 'me')[0], 'p1'),
  ...patch,
})

it('moves plan → play → reflect → next game → session review', () => {
  expect(phaseOf(draft({ games: [game()] }))).toEqual({ kind: 'playing', index: 0, number: 1 })
  expect(phaseOf(draft({ games: [game({ finishedAt: 'x' })] }))).toEqual({
    kind: 'reflecting',
    index: 0,
    number: 1,
  })
  const one = game({ finishedAt: 'x', reflectedAt: 'y' })
  expect(phaseOf(draft({ games: [one] }))).toEqual({ kind: 'between', index: 1, number: 2 })
  expect(phaseOf(draft({ games: [one], closing: { wrapUp: true } }))).toEqual({ kind: 'closing' })
  expect(phaseOf(draft({ games: [one, one] }))).toEqual({ kind: 'closing' })
  expect(phaseOf(draft({ status: 'ended', games: [one] }))).toEqual({ kind: 'ended' })
})

it('picks the deeper question from the game, and says why', () => {
  expect(deeperPrompt(snap(), 2)).toMatchObject({
    id: 'focus-slip',
    why: 'You rated your focus 2 of 5.',
  })
  expect(deeperPrompt(undefined).id).toBe('replay')
  expect(deeperPrompt(snap({ remake: true })).id).toBe('replay')
  expect(deeperPrompt(snap({ deaths: 8 }))).toMatchObject({
    id: 'deaths',
    why: 'You died 8 times.',
  })
  expect(deeperPrompt(snap({ cs: 100, gameDuration: 1800 }))).toMatchObject({
    id: 'farm',
    why: '3.3 CS a minute.',
  })
  // Supports aren't asked about farm.
  expect(deeperPrompt(snap({ cs: 30, role: 'UTILITY', gameDuration: 1800 })).id).not.toBe('farm')
  expect(deeperPrompt(snap({ kills: 1, assists: 2, teamKills: 30 })).id).toBe('presence')
  expect(deeperPrompt(snap({ win: false })).id).toBe('control')
  expect(deeperPrompt(snap()).id).toBe('punish')
})

it('suggests stopping when tilted or after two losses in a row', () => {
  expect(stopReason([game({ reflection: { answers: [], mental: 'tilted' } })])).toMatch(/tilted/)
  expect(
    stopReason([game({ match: snap({ win: false }) }), game({ match: snap({ win: false }) })]),
  ).toMatch(/Two losses/)
  expect(stopReason([game({ match: snap({ win: false }) }), game({ match: snap() })])).toBeNull()
  expect(stopReason([game({ reflection: { answers: [], mental: 'steady' } })])).toBeNull()
})

it('finds the game played after starting, preferring the live game seen', () => {
  const start = Date.UTC(2026, 10, 10, 12)
  const games = gamesFor(
    [
      match('EUW1_1', {}, { gameCreation: start - 60 * 60000 }),
      match('EUW1_2', {}, { gameCreation: start + 2 * 60000 }),
      match(
        'EUW1_3',
        { championId: 238, championName: 'Zed' },
        { gameCreation: start + 40 * 60000 },
      ),
    ],
    'me',
  )
  const entry = game({ startedAt: new Date(start).toISOString() })
  expect(findPlayedGame(games, entry, new Set())?.id).toBe('EUW1_2')
  expect(findPlayedGame(games, entry, new Set(['EUW1_2']))?.id).toBe('EUW1_3')
  expect(
    findPlayedGame(
      games,
      { ...entry, live: { championId: 238, gameStartTime: start + 41 * 60000 } },
      new Set(),
    )?.id,
  ).toBe('EUW1_3')
  expect(
    findPlayedGame(
      games,
      game({ startedAt: new Date(start + 90 * 60000).toISOString() }),
      new Set(),
    ),
  ).toBeUndefined()
})

it('averages only rated games', () => {
  expect(averageFocus([game()])).toBeNull()
  expect(
    averageFocus([
      game({ reflection: { answers: [], focusRating: 2 } }),
      game({ reflection: { answers: [], focusRating: 5 } }),
      game(),
    ]),
  ).toBe(3.5)
})

it('doesn’t count a remake as one of the planned games', () => {
  const one = game({ finishedAt: 'x', reflectedAt: 'y' })
  const remade = game({ finishedAt: 'x', reflectedAt: 'y', skipped: 'remake' })
  expect(phaseOf(draft({ games: [one, remade] }))).toEqual({
    kind: 'between',
    index: 2,
    number: 2,
  })
  expect(phaseOf(draft({ games: [one, remade, game()] }))).toEqual({
    kind: 'playing',
    index: 2,
    number: 2,
  })
  // Two losses either side of a remake are still two in a row.
  const loss = game({ match: snap({ win: false }) })
  expect(stopReason([loss, { ...remade, match: snap({ remake: true }) }, loss])).toMatch(
    /Two losses/,
  )
})

it('ends a live game on one miss once it’s long enough, else on two', () => {
  const now = Date.UTC(2026, 11, 13, 20)
  const short = { championId: 103, gameStartTime: now - 5 * 60000 }
  const long = { championId: 103, gameStartTime: now - 20 * 60000 }
  const loading = { championId: 103, gameStartTime: 0 }
  expect(liveGameOver(short, 1, now)).toBe(false)
  expect(liveGameOver(short, 2, now)).toBe(true)
  expect(liveGameOver(long, 1, now)).toBe(true)
  expect(liveGameOver(loading, 1, now)).toBe(false)
  expect(sameLiveGame(long, { ...long })).toBe(true)
  expect(sameLiveGame(long, { ...long, championId: 238 })).toBe(false)
  expect(sameLiveGame(loading, { ...loading })).toBe(false)
  expect(sameLiveGame(undefined, long)).toBe(false)
})
