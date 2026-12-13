import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { PlayHome, PlaySessionView } from './Play'
import type { PlayRepository, PlaySession } from '../lib/play'
import type { ObjectiveList, ObjectivesRepository } from '../lib/objectives'
import type { LeagueRepository, LiveGame } from '../lib/league-repository'
import { match } from '../test/league-fixture'

const at = '2026-12-13T10:00:00Z'
const objectiveList: ObjectiveList = {
  playerName: null,
  objectives: [
    {
      id: 'o1',
      phase: 'in_game',
      title: 'Track the enemy jungler',
      details: 'Look at the map after every wave',
      revision: 1,
      archivedAt: null,
      editedRole: 'owner',
      editedBy: null,
      createdAt: at,
      updatedAt: at,
    },
    {
      id: 'o2',
      phase: 'post_game',
      title: 'Review every death',
      details: '',
      revision: 1,
      archivedAt: null,
      editedRole: 'owner',
      editedBy: null,
      createdAt: at,
      updatedAt: at,
    },
  ],
}

function objectives(): ObjectivesRepository {
  return {
    role: 'owner',
    load: vi.fn(async () => structuredClone(objectiveList)),
    change: vi.fn(async () => structuredClone(objectiveList)),
  }
}

/** An in-memory server: one active session at a time, revision-checked saves. */
function sessions(initial: PlaySession[] = []) {
  const rows = structuredClone(initial)
  const repository: PlayRepository = {
    list: vi.fn(async () => structuredClone(rows)),
    start: vi.fn(async (brief, plannedGames) => {
      const session: PlaySession = {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'active',
        brief: { ...brief, carryIn: rows.find((r) => r.status === 'ended')?.closing.next ?? '' },
        plannedGames,
        games: [{ id: 'g1', startedAt: new Date().toISOString() }],
        closing: {},
        revision: 1,
        createdAt: at,
        updatedAt: at,
        endedAt: null,
      }
      rows.unshift(session)
      return structuredClone(session)
    }),
    save: vi.fn(async (id, revision, draft) => {
      const row = rows.find((r) => r.id === id)!
      if (row.revision !== revision) throw new Error('This session changed in another tab.')
      Object.assign(row, structuredClone(draft), { revision: revision + 1 })
      return structuredClone(row)
    }),
    remove: vi.fn(async (id) => {
      rows.splice(
        rows.findIndex((r) => r.id === id),
        1,
      )
    }),
  }
  return { repository, rows }
}

function league(live: LiveGame[] = [{ inGame: false }]): LeagueRepository {
  // A game that started just now, so it's the one the session finds.
  const played = match('EUW1_9', { deaths: 8 }, { gameCreation: Date.now() })
  return {
    profiles: vi.fn(async () => [
      {
        id: 'p1',
        platform: 'euw1',
        puuid: 'me',
        gameName: 'Me',
        tagLine: 'EUW',
        profileIconId: 1,
        summonerLevel: 100,
        ranks: [],
        syncedAt: null,
      },
    ]),
    matches: vi.fn(async () => [played, match('EUW1_1')]),
    matchRecordings: vi.fn(async () => ({ EUW1_9: 'rec-9' })),
    sync: vi.fn(async () => ({ nextStart: 0, hasMore: false })),
    refreshProfile: vi.fn(async () => {}),
    liveGame: vi.fn(async () => (live.length > 1 ? live.shift()! : live[0])),
  } as unknown as LeagueRepository
}

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

it('briefs you, then plays, reflects and reviews the session', async () => {
  const user = userEvent.setup()
  const server = sessions()
  const goals = objectives()
  render(<PlayHome repository={server.repository} objectives={goals} league={league()} />)

  // Plan: the first in-game objective is the focus unless you pick another.
  expect(await screen.findByRole('radio', { name: /Track the enemy jungler/ })).toBeChecked()
  expect(screen.getByText('Review every death')).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: '2' }))
  await user.click(screen.getByRole('button', { name: /I’m ready, start playing/ }))
  expect(server.repository.start).toHaveBeenCalledWith(
    {
      focus: {
        objectiveId: 'o1',
        title: 'Track the enemy jungler',
        details: 'Look at the map after every wave',
      },
      postGame: ['Review every death'],
    },
    2,
  )

  // Play: just the focus.
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Track the enemy jungler' }),
  ).toBeVisible()
  expect(screen.getByText(/GAME 1 OF 2/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /Game over, reflect now/ }))

  // Reflect: the game is found, then one question at a time.
  expect(await screen.findByText('Victory')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Watch VOD/ })).toHaveAttribute('href', '#/video/rec-9')
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await user.keyboard('4')
  expect(screen.getByRole('radio', { name: '4: Most of the game' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await user.type(screen.getByLabelText('What did you do well?'), 'Tracked the first clear')
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  // An empty answer is an honest skip.
  await user.click(screen.getByRole('button', { name: 'Skip' }))
  await user.type(
    screen.getByLabelText('What could you have done differently?'),
    'Backed when bot was shoved',
  )
  await user.keyboard('{Meta>}{Enter}{/Meta}')
  // Eight deaths: the extra question is about them, and says so.
  expect(screen.getByText('Asked because: You died 8 times.')).toBeInTheDocument()
  await user.type(screen.getByLabelText(/Pick one death/), 'Face-checked river at 14')
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  await user.click(screen.getByRole('radio', { name: /Steady/ }))
  await user.type(screen.getByLabelText('Next game, I will…'), 'Ward before stepping up')
  await user.click(screen.getByRole('button', { name: 'Finish reflection' }))

  // Between games: the focus again and what you said.
  expect(await screen.findByRole('heading', { name: 'Before game 2' })).toBeVisible()
  expect(screen.getByText('Ward before stepping up')).toBeInTheDocument()
  const saved = server.rows[0].games[0]
  expect(saved.match?.matchId).toBe('EUW1_9')
  expect(saved.reflection).toMatchObject({
    focusRating: 4,
    mental: 'steady',
    next: 'Ward before stepping up',
  })
  // The skipped question left nothing behind.
  expect(saved.reflection?.answers.map((a) => a.id).sort()).toEqual(['deaths', 'different', 'well'])
  await user.click(screen.getByRole('button', { name: 'End the session here' }))

  // Session review: a habit now moves the objective to past objectives.
  expect(await screen.findByRole('heading', { name: 'How did the session go?' })).toBeVisible()
  expect(screen.getByText(/Average focus 4.0 of 5/)).toBeInTheDocument()
  await user.type(screen.getByLabelText(/What did you learn/), 'Map checks after waves work')
  await user.click(screen.getByRole('radio', { name: /habit now/ }))
  await user.type(screen.getByLabelText(/Next session, start with/), 'Pick a new focus')
  await user.click(screen.getByRole('button', { name: /Finish session/ }))
  await waitFor(() => expect(window.location.hash).toBe(`#/play/${server.rows[0].id}`))
  expect(goals.change).toHaveBeenCalledWith({ action: 'archive', id: 'o1' })
  expect(server.rows[0]).toMatchObject({
    status: 'ended',
    closing: { verdict: 'habit', learned: 'Map checks after waves work', next: 'Pick a new focus' },
  })
})

const inGame = (minutes: number, championId = 103): LiveGame => ({
  inGame: true,
  queueId: 420,
  gameStartTime: Date.now() - minutes * 60000,
  championId,
  allies: [],
  enemies: [],
})
const recheck = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
const started = async (server: ReturnType<typeof sessions>, planned = 1) => {
  await server.repository.start(
    { focus: { objectiveId: null, title: 'Stay calm', details: '' }, postGame: [] },
    planned,
  )
}

it('moves to the reflection by itself when the live game ends', async () => {
  const server = sessions()
  await started(server)
  render(
    <PlayHome
      repository={server.repository}
      objectives={objectives()}
      league={league([inGame(20), { inGame: false }])}
    />,
  )
  expect(await screen.findByText(/20 min/)).toBeInTheDocument()
  await waitFor(() => expect(server.rows[0].games[0].live?.championId).toBe(103))
  await recheck()
  expect(await screen.findByText(/How well did you stick to your focus/)).toBeInTheDocument()
  expect(server.rows[0].games[0].finishedAt).toBeTruthy()
})

it('waits for a second miss before ending a game that just started', async () => {
  const server = sessions()
  await started(server)
  render(
    <PlayHome
      repository={server.repository}
      objectives={objectives()}
      league={league([inGame(5), { inGame: false }, { inGame: false }])}
    />,
  )
  await waitFor(() => expect(server.rows[0].games[0].live?.championId).toBe(103))
  await recheck()
  await waitFor(() =>
    expect(screen.getByText(/Checking whether your game has finished/)).toBeVisible(),
  )
  expect(server.rows[0].games[0].finishedAt).toBeUndefined()
  await recheck()
  expect(await screen.findByText(/How well did you stick to your focus/)).toBeInTheDocument()
})

it('notices a finished game in your history when there’s no live game to watch', async () => {
  const server = sessions()
  await started(server)
  server.rows[0].games[0].startedAt = new Date(Date.now() - 30 * 60000).toISOString()
  const lol = league()
  delete (lol as Partial<LeagueRepository>).liveGame
  render(<PlayHome repository={server.repository} objectives={objectives()} league={lol} />)
  expect(await screen.findByText(/How well did you stick to your focus/)).toBeInTheDocument()
  expect(server.rows[0].games[0].match?.matchId).toBe('EUW1_9')
})

it('skips a remake without counting it', async () => {
  const user = userEvent.setup()
  const server = sessions()
  await started(server, 2)
  server.rows[0].games[0].finishedAt = new Date().toISOString()
  const lol = league()
  vi.mocked(lol.matches).mockResolvedValue([
    match('EUW1_9', { gameEndedInEarlySurrender: true }, { gameCreation: Date.now() }),
  ])
  render(<PlayHome repository={server.repository} objectives={objectives()} league={lol} />)
  await user.click(await screen.findByRole('button', { name: 'Skip it' }))
  // Still game 1: the remake didn't use up a game.
  expect(await screen.findByRole('heading', { name: 'Before game 1' })).toBeVisible()
  expect(server.rows[0].games[0]).toMatchObject({ skipped: 'remake' })
})

it('opens the session already started in another tab', async () => {
  const user = userEvent.setup()
  const server = sessions()
  render(<PlayHome repository={server.repository} objectives={objectives()} league={league()} />)
  await screen.findByRole('heading', { name: 'Before you queue' })
  await started(server) // the other tab
  vi.mocked(server.repository.start).mockRejectedValueOnce(
    new Error('A session is already in progress'),
  )
  await user.click(screen.getByRole('button', { name: /I’m ready, start playing/ }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Stay calm' })).toBeVisible()
})

it('keeps the review open and the objective current when finishing fails', async () => {
  const user = userEvent.setup()
  const server = sessions()
  await server.repository.start(
    {
      focus: { objectiveId: 'o1', title: 'Track the enemy jungler', details: '' },
      postGame: [],
    },
    1,
  )
  Object.assign(server.rows[0], { closing: { wrapUp: true }, games: [] })
  const goals = objectives()
  render(<PlayHome repository={server.repository} objectives={goals} league={league()} />)
  await user.click(await screen.findByRole('radio', { name: /habit now/ }))
  vi.mocked(server.repository.save).mockRejectedValueOnce(new Error('Network down'))
  await user.click(screen.getByRole('button', { name: /Finish session/ }))
  expect(await screen.findByText(/Couldn’t finish the session/)).toBeVisible()
  expect(screen.getByRole('heading', { name: 'How did the session go?' })).toBeVisible()
  expect(goals.change).not.toHaveBeenCalled()
  expect(window.location.hash).toBe('')
})

it('carries the last session’s note into the brief and lists past sessions', async () => {
  const past: PlaySession = {
    id: '22222222-2222-4222-8222-222222222222',
    status: 'ended',
    brief: {
      focus: { objectiveId: null, title: 'Last hit under tower', details: '' },
      postGame: [],
      carryIn: '',
    },
    plannedGames: 1,
    games: [
      { id: 'g', startedAt: at, reflectedAt: at, reflection: { answers: [], focusRating: 3 } },
    ],
    closing: { next: 'Ping before roaming' },
    revision: 3,
    createdAt: at,
    updatedAt: at,
    endedAt: at,
  }
  const server = sessions([past])
  render(<PlayHome repository={server.repository} objectives={objectives()} league={league()} />)
  expect(await screen.findByText('Ping before roaming')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Last hit under tower/ })).toHaveAttribute(
    'href',
    `#/play/${past.id}`,
  )
  cleanup()
  render(<PlaySessionView id={past.id} repository={server.repository} league={league()} />)
  expect(await screen.findByRole('heading', { name: 'Last hit under tower' })).toBeVisible()
  expect(screen.getByText('About half the game')).toBeInTheDocument()
})

it('discards a session cancelled before the first game', async () => {
  const user = userEvent.setup()
  const server = sessions()
  await server.repository.start(
    { focus: { objectiveId: null, title: 'Stay calm', details: '' }, postGame: [] },
    3,
  )
  render(<PlayHome repository={server.repository} objectives={objectives()} league={league()} />)
  await user.click(await screen.findByRole('button', { name: 'Cancel session' }))
  await user.click(screen.getByRole('button', { name: 'End session' }))
  await waitFor(() => expect(server.rows).toHaveLength(0))
  expect(await screen.findByRole('heading', { name: 'Before you queue' })).toBeVisible()
})
