import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  Target,
  Trash2,
} from 'lucide-react'
import { Dialog } from './Dialog'
import { AddGameDialog } from './AddGameDialog'
import { Champion } from './LeagueParts'
import { GameCard } from './GameCard'
import { useObjectives } from './LearningObjectives'
import { leagueRepository, type LeagueRepository } from '../lib/league-repository'
import { gamesFor, type LeagueProfile } from '../lib/league'
import { useLiveGame } from '../lib/own-games'
import { currentObjectives, ownerObjectives, type ObjectivesRepository } from '../lib/objectives'
import { championLabel } from '../lib/champions'
import {
  averageFocus,
  corePrompts,
  countedGames,
  deeperPrompt,
  findPlayedGame,
  focusScale,
  liveGameOver,
  matchSnapshot,
  maxGames,
  mentalStates,
  phaseOf,
  playRepository,
  sameLiveGame,
  stopReason,
  textMax,
  verdicts,
  type Answer,
  type Focus,
  type Phase,
  type GameSnapshot,
  type PlayGame,
  type PlayRepository,
  type PlaySession,
  type Prompt,
  type Reflection,
  type SessionDraft,
} from '../lib/play'
import '../play.css'

const saveDelayMs = 700

const dateLabel = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(
    new Date(value),
  )

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function useSessions(repository: PlayRepository) {
  const [sessions, setSessions] = useState<PlaySession[] | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    repository
      .list()
      .then((rows) => active && setSessions(rows ?? []))
      .catch((e: Error) => active && setError(e.message))
    return () => {
      active = false
    }
  }, [repository, version])
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { sessions, error, reload }
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="loading-state" role="status">
      <LoaderCircle className="spin" />
      {children}
    </div>
  )
}

/** `#/play`: the session in progress, or the brief that starts one. */
export function PlayHome({
  repository = playRepository,
  objectives = ownerObjectives,
  league = leagueRepository,
}: {
  repository?: PlayRepository
  objectives?: ObjectivesRepository
  league?: LeagueRepository
}) {
  const { sessions, error, reload } = useSessions(repository)
  if (error) return <div className="notice error">{error}</div>
  if (!sessions) return <Loading>Loading…</Loading>
  const active = sessions.find((s) => s.status === 'active')
  if (active)
    return (
      <ActiveSession
        key={active.id}
        session={active}
        repository={repository}
        objectives={objectives}
        league={league}
        onGone={reload}
      />
    )
  return (
    <SessionBrief
      repository={repository}
      objectives={objectives}
      past={sessions}
      onStarted={reload}
    />
  )
}

// ——— Plan: read your objectives, choose one focus, commit to a number of games ———

function SessionBrief({
  repository,
  objectives,
  past,
  onStarted,
}: {
  repository: PlayRepository
  objectives: ObjectivesRepository
  past: PlaySession[]
  onStarted(): void
}) {
  const model = useObjectives(objectives)
  const current = currentObjectives(model.list)
  const inGame = current.filter((o) => o.phase === 'in_game')
  const postGame = current.filter((o) => o.phase === 'post_game')
  const [choice, setChoice] = useState<string | null>(null)
  const [custom, setCustom] = useState('')
  const [planned, setPlanned] = useState(3)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  // The server carries in the latest session's note, even an empty one: show the same.
  const lastNext = past.find((s) => s.status === 'ended')?.closing.next?.trim()
  // Start on the first in-game objective: the one at the top of your list.
  const chosen = choice ?? (inGame[0]?.id || (model.list ? 'custom' : null))
  const objective = inGame.find((o) => o.id === chosen)
  const focus: Focus | null = objective
    ? { objectiveId: objective.id, title: objective.title, details: objective.details }
    : chosen === 'custom' && custom.trim()
      ? { objectiveId: null, title: custom.trim(), details: '' }
      : null

  const start = async () => {
    if (!focus) return
    setStarting(true)
    setError('')
    try {
      await repository.start({ focus, postGame: postGame.map((o) => o.title) }, planned)
      onStarted()
    } catch (e) {
      // Started in another tab: open that one.
      if (/already in progress/.test((e as Error).message)) return onStarted()
      setError((e as Error).message)
      setStarting(false)
    }
  }

  return (
    <section className="play-page">
      <header className="play-head">
        <span className="eyebrow">PLAY</span>
        <h1>Before you queue</h1>
        <p className="play-lede">
          Read what you’re working on, choose one thing to focus on, and decide how many games
          you’ll play. After each game you’ll reflect for a couple of minutes before the next.
        </p>
      </header>

      {lastNext && (
        <div className="play-carry">
          <span className="play-label">From your last session</span>
          <p>{lastNext}</p>
        </div>
      )}

      <div className="play-block">
        <div className="play-block-head">
          <h2>Your focus</h2>
          <a className="text-link" href="#/objectives">
            Edit objectives <ChevronRight size={13} />
          </a>
        </div>
        {!model.list ? (
          model.error ? (
            <div className="notice error">{model.error}</div>
          ) : (
            <Loading>Loading your objectives…</Loading>
          )
        ) : (
          <div className="play-options" role="radiogroup" aria-label="Focus for this session">
            {inGame.map((o, i) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={chosen === o.id}
                className={`play-option ${chosen === o.id ? 'selected' : ''}`}
                onClick={() => setChoice(o.id)}
              >
                <span className="play-option-mark" aria-hidden="true">
                  {chosen === o.id ? <Check size={13} /> : i + 1}
                </span>
                <span className="play-option-body">
                  <strong>{o.title}</strong>
                  {o.details && <small>{o.details}</small>}
                </span>
              </button>
            ))}
            <div
              className={`play-option custom ${chosen === 'custom' ? 'selected' : ''}`}
              onClick={() => setChoice('custom')}
            >
              <button
                type="button"
                role="radio"
                aria-checked={chosen === 'custom'}
                aria-label="Something else, just for this session"
                className="play-option-mark"
                onClick={() => setChoice('custom')}
              >
                {chosen === 'custom' && <Check size={13} />}
              </button>
              <input
                value={custom}
                maxLength={200}
                aria-label="Focus for this session"
                placeholder={
                  inGame.length
                    ? 'Something else, just for this session'
                    : 'What will you focus on? e.g. Track the enemy jungler'
                }
                onFocus={() => setChoice('custom')}
                onChange={(e) => setCustom(e.target.value)}
              />
            </div>
          </div>
        )}
        {model.list && inGame.length === 0 && (
          <p className="play-note">
            You have no in-game objectives yet. Add some on{' '}
            <a className="inline-link" href="#/objectives">
              Learning objectives
            </a>{' '}
            to choose from them here.
          </p>
        )}
      </div>

      {postGame.length > 0 && (
        <div className="play-block">
          <h2>After each game</h2>
          <ul className="play-postgame">
            {postGame.map((o) => (
              <li key={o.id}>{o.title}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="play-block">
        <h2>How many games?</h2>
        <div className="play-count" role="radiogroup" aria-label="Games this session">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={planned === n}
              className={planned === n ? 'selected' : ''}
              onClick={() => setPlanned(n)}
            >
              {n}
            </button>
          ))}
        </div>
        <p className="play-note">Decide now, while you’re fresh. Stopping on plan is a win too.</p>
      </div>

      {error && <div className="notice error">{error}</div>}
      <div className="play-actions">
        <button
          className="button play-go"
          disabled={!focus || starting}
          onClick={() => void start()}
        >
          {starting ? <LoaderCircle size={16} className="spin" /> : null}
          I’m ready, start playing
          <ArrowRight size={16} />
        </button>
      </div>

      <PastSessions sessions={past} />
    </section>
  )
}

function PastSessions({ sessions }: { sessions: PlaySession[] }) {
  const ended = sessions.filter((s) => s.status === 'ended')
  if (!ended.length) return null
  return (
    <div className="play-history">
      <h2>Past sessions</h2>
      <ul>
        {ended.map((s) => {
          const played = countedGames(s.games).filter((g) => g.reflectedAt || g.match)
          const wins = played.filter((g) => g.match?.win && !g.match.remake).length
          const losses = played.filter((g) => g.match && !g.match.win && !g.match.remake).length
          const avg = averageFocus(s.games)
          return (
            <li key={s.id}>
              <a href={`#/play/${s.id}`}>
                <span className="play-history-main">
                  <strong>{s.brief.focus.title}</strong>
                  <small>
                    {dateLabel(s.createdAt)} · {plural(played.length, 'game')}
                    {wins + losses > 0 && ` · ${wins}W ${losses}L`}
                  </small>
                </span>
                {avg !== null && (
                  <span className="play-history-focus" title="Average focus rating">
                    <FocusDots value={avg} />
                    {avg.toFixed(1)}
                  </span>
                )}
                <ChevronRight size={15} />
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function FocusDots({ value }: { value: number }) {
  return (
    <span className="focus-dots" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={n <= Math.round(value) ? 'on' : ''} />
      ))}
    </span>
  )
}

// ——— The session in progress: autosaved, revision-checked ———

type SaveState = 'saved' | 'saving' | 'unsaved' | 'error'

function useSessionDraft(session: PlaySession, repository: PlayRepository) {
  const [draft, setDraft] = useState<SessionDraft>({
    status: session.status,
    plannedGames: session.plannedGames,
    games: session.games,
    closing: session.closing,
  })
  const [state, setState] = useState<SaveState>('saved')
  const [message, setMessage] = useState('')
  const latest = useRef(draft)
  const revision = useRef(session.revision)
  const dirty = useRef(false)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<number | undefined>(undefined)
  const stopped = useRef(false)
  const alive = useRef(true)

  /** Saves now; resolves true once everything on screen is saved. */
  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    const run = saving.current.then(async (): Promise<boolean> => {
      if (stopped.current) return false
      if (!dirty.current) return true
      const sent = latest.current
      dirty.current = false
      if (alive.current) setState('saving')
      try {
        const saved = await repository.save(session.id, revision.current, sent)
        revision.current = saved.revision
        if (alive.current) {
          setState(dirty.current ? 'unsaved' : 'saved')
          setMessage('')
        }
        return true
      } catch (e) {
        // Keep everything on screen; stop saving so a stale tab can't overwrite newer answers.
        dirty.current = true
        stopped.current =
          (e as { code?: string }).code === '40001' || /another tab/.test((e as Error).message)
        if (alive.current) {
          setState('error')
          setMessage(
            stopped.current
              ? 'This session changed in another tab. Copy anything you need, then reload.'
              : `Couldn’t save: ${(e as Error).message}. Your answers are still here; keep going to retry.`,
          )
        }
        return false
      }
    })
    saving.current = run.then(() => {})
    return run
  }, [repository, session.id])

  const update = useCallback(
    (change: (old: SessionDraft) => SessionDraft, now = false) => {
      const next = change(latest.current)
      latest.current = next
      dirty.current = true
      setDraft(next)
      if (!stopped.current) setState('unsaved')
      window.clearTimeout(timer.current)
      if (now) return flush()
      timer.current = window.setTimeout(() => void flush(), saveDelayMs)
      return Promise.resolve(true)
    },
    [flush],
  )

  useEffect(() => {
    alive.current = true
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault()
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      alive.current = false
      window.removeEventListener('beforeunload', leave)
      void flush()
    }
  }, [flush])

  const stop = useCallback(async () => {
    stopped.current = true
    window.clearTimeout(timer.current)
    await saving.current
  }, [])

  return { draft, update, state, message, stop }
}

function ActiveSession({
  session,
  repository,
  objectives,
  league,
  onGone,
}: {
  session: PlaySession
  repository: PlayRepository
  objectives: ObjectivesRepository
  league: LeagueRepository
  onGone(): void
}) {
  const { draft, update, state, message, stop } = useSessionDraft(session, repository)
  const [profiles, setProfiles] = useState<LeagueProfile[] | null>(null)
  const [recordings, setRecordings] = useState<Record<string, string>>({})
  const [ending, setEnding] = useState(false)
  const [actionError, setActionError] = useState('')
  useEffect(() => {
    let active = true
    league
      .profiles()
      .then((rows) => active && setProfiles(rows ?? []))
      .catch(() => active && setProfiles([]))
    league
      .matchRecordings?.()
      .then((map) => active && setRecordings(map ?? {}))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [league])

  // Ending is saved before leaving this page, so until then it's still the review.
  const phase: Phase = draft.status === 'ended' ? { kind: 'closing' } : phaseOf(draft)
  const setGame = (index: number, patch: Partial<PlayGame>, now = false) =>
    update(
      (d) => ({ ...d, games: d.games.map((g, i) => (i === index ? { ...g, ...patch } : g)) }),
      now,
    )
  const focus = session.brief.focus
  const counted = countedGames(draft.games)
  // Once you've decided to stop, the unplayed games drop off the track.
  const total = draft.closing.wrapUp ? counted.length : Math.max(draft.plannedGames, counted.length)
  const current =
    phase.kind === 'playing' || phase.kind === 'reflecting' || phase.kind === 'between'
      ? phase.number - 1
      : -1
  const claimedExcept = (index: number) =>
    new Set(draft.games.flatMap((g, i) => (i !== index && g.match ? [g.match.matchId] : [])))
  // Ending now drops a game that never started; with nothing else played, nothing is left.
  const unstarted = phase.kind === 'playing' && !draft.games.at(-1)?.live
  const nothingPlayed =
    (unstarted && counted.length === 1) || (phase.kind === 'between' && counted.length === 0)

  const cancel = async () => {
    setActionError('')
    try {
      await stop()
      await repository.remove(session.id)
      onGone()
    } catch (e) {
      setActionError(`Couldn’t discard the session: ${(e as Error).message}`)
    }
  }
  // Ending early: an unstarted game is dropped; one you're in still gets its reflection.
  const endEarly = async () => {
    setEnding(false)
    if (nothingPlayed) return cancel()
    if (unstarted)
      return update(
        (d) => ({ ...d, games: d.games.slice(0, -1), closing: { ...d.closing, wrapUp: true } }),
        true,
      )
    return update(
      (d) => ({
        ...d,
        games: d.games.map((g, i) =>
          i === d.games.length - 1 && !g.finishedAt
            ? { ...g, finishedAt: new Date().toISOString() }
            : g,
        ),
        closing: { ...d.closing, wrapUp: true },
      }),
      true,
    )
  }

  return (
    <section className="play-page">
      <div className="play-bar">
        <ol className="play-track" aria-label="Games this session">
          {Array.from({ length: total }, (_, i) => {
            const game = counted[i]
            const status = game?.reflectedAt ? 'done' : i === current ? 'now' : ''
            return (
              <li key={i} className={status} aria-current={status === 'now' ? 'step' : undefined}>
                {game?.match ? (
                  <Champion
                    id={game.match.championId}
                    name={championLabel(game.match.championName)}
                    size={22}
                  />
                ) : (
                  <span>{i + 1}</span>
                )}
              </li>
            )
          })}
          <li className={phase.kind === 'closing' ? 'now wrap' : 'wrap'}>
            <Target size={13} aria-label="Session review" />
          </li>
        </ol>
        <span className={`save-state ${state}`} role="status">
          {state === 'saving'
            ? 'Saving…'
            : state === 'error'
              ? 'Not saved'
              : state === 'saved'
                ? 'Saved'
                : ''}
        </span>
        {phase.kind !== 'closing' && !draft.closing.wrapUp && (
          <button className="text-link" onClick={() => setEnding(true)}>
            {nothingPlayed ? 'Cancel session' : 'End session'}
          </button>
        )}
      </div>
      {(message || actionError) && <div className="notice error">{message || actionError}</div>}

      {phase.kind === 'playing' && (
        <PlayingStage
          key={draft.games[phase.index].id}
          number={phase.number}
          total={draft.plannedGames}
          focus={focus}
          previous={countedGames(draft.games.slice(0, phase.index)).at(-1)?.reflection?.next}
          previousLive={draft.games[phase.index - 1]?.live}
          carryIn={phase.number === 1 ? session.brief.carryIn : ''}
          game={draft.games[phase.index]}
          claimed={claimedExcept(phase.index)}
          league={league}
          profiles={profiles}
          onLive={(live) => setGame(phase.index, { live }, true)}
          onFinished={(match) =>
            setGame(
              phase.index,
              { finishedAt: new Date().toISOString(), ...(match ? { match } : {}) },
              true,
            )
          }
        />
      )}
      {phase.kind === 'reflecting' && (
        <ReflectStage
          key={draft.games[phase.index].id}
          number={phase.number}
          focus={focus}
          postGame={session.brief.postGame}
          game={draft.games[phase.index]}
          claimed={claimedExcept(phase.index)}
          league={league}
          profiles={profiles}
          recordings={recordings}
          lastOfSession={draft.closing.wrapUp || phase.number >= draft.plannedGames}
          onChange={(patch, now) => setGame(phase.index, patch, now)}
        />
      )}
      {phase.kind === 'between' && (
        <BetweenStage
          number={phase.number}
          total={draft.plannedGames}
          focus={focus}
          games={draft.games}
          onStart={() =>
            update(
              (d) => ({
                ...d,
                games: [
                  ...d.games,
                  { id: crypto.randomUUID(), startedAt: new Date().toISOString() },
                ],
              }),
              true,
            )
          }
          onEnd={() => update((d) => ({ ...d, closing: { ...d.closing, wrapUp: true } }), true)}
        />
      )}
      {phase.kind === 'closing' && (
        <ClosingStage
          focus={focus}
          draft={draft}
          objectives={objectives}
          onChange={(closing) => update((d) => ({ ...d, closing: { ...d.closing, ...closing } }))}
          onAnotherGame={
            draft.games.length < maxGames
              ? () =>
                  update(
                    (d) => ({
                      ...d,
                      plannedGames: Math.max(d.plannedGames, countedGames(d.games).length + 1),
                      closing: { ...d.closing, wrapUp: false },
                      games: [
                        ...d.games,
                        { id: crypto.randomUUID(), startedAt: new Date().toISOString() },
                      ],
                    }),
                    true,
                  )
              : undefined
          }
          onFinish={async () => {
            if (await update((d) => ({ ...d, status: 'ended' }), true)) return true
            // Not saved: stay in the review with everything still on screen.
            void update((d) => ({ ...d, status: 'active' }))
            return false
          }}
          onDone={() => {
            window.location.hash = `/play/${session.id}`
          }}
        />
      )}

      {ending && (
        <Dialog title="End this session?" onClose={() => setEnding(false)}>
          <p className="dialog-intro">
            {nothingPlayed
              ? 'You haven’t played a game yet, so the session will be discarded.'
              : unstarted && phase.kind === 'playing'
                ? `Game ${phase.number} hasn’t started, so it won’t be counted. You’ll go straight to the session review.`
                : phase.kind === 'between'
                  ? 'You’ll go straight to the session review.'
                  : 'You’ll finish reflecting on this game, then review the session.'}
          </p>
          <div className="dialog-actions">
            <button className="button secondary" onClick={() => setEnding(false)}>
              Keep playing
            </button>
            <button className="button" onClick={() => void endEarly()}>
              End session
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}

// ——— Play: just the focus, and a quiet check for your game ———

const empty: LeagueProfile[] = []
const modKey =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

function minutesSince(epoch: number, now: number) {
  return Math.max(0, Math.floor((now - epoch) / 60000))
}

/** Only the account seen in game needs checking; without one, any could have played. */
function playedOn(profiles: LeagueProfile[], live: PlayGame['live']) {
  const seen = profiles.filter((p) => p.id === live?.profileId)
  return seen.length ? seen : profiles
}

/** These accounts' games, freshly synced, newest first. */
async function syncedGames(league: LeagueRepository, profiles: LeagueProfile[]) {
  // Riot usually lists a game a minute or two after it ends.
  await Promise.allSettled(profiles.map((p) => league.sync(p.id, 0)))
  const rows = await Promise.all(
    profiles.map(async (p) =>
      gamesFor(await league.matches(p.id), p.puuid).map((g) => ({ ...g, profileId: p.id })),
    ),
  )
  return rows.flat()
}

function PlayingStage({
  number,
  total,
  focus,
  previous,
  previousLive,
  carryIn,
  game,
  claimed,
  league,
  profiles,
  onLive,
  onFinished,
}: {
  number: number
  total: number
  focus: Focus
  previous?: string
  previousLive?: PlayGame['live']
  carryIn: string
  game: PlayGame
  claimed: Set<string>
  league: LeagueRepository
  profiles: LeagueProfile[] | null
  onLive(live: NonNullable<PlayGame['live']>): void
  onFinished(match?: GameSnapshot): void
}) {
  // The page usually sits behind the game, so keep checking while hidden.
  const live = useLiveGame(league, profiles ?? empty, { background: true })
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [])
  // Seen in game: remember which game it was, so the right match is picked afterwards.
  // The last game can linger in Riot's answer for a moment; that one isn't this game.
  const seen =
    live.game &&
    !sameLiveGame(previousLive, {
      championId: live.game.championId,
      gameStartTime: live.game.gameStartTime,
    })
      ? live.game
      : null
  useEffect(() => {
    if (
      seen &&
      (!game.live ||
        (game.live.gameStartTime === 0 && seen.gameStartTime !== 0) ||
        game.live.championId !== seen.championId)
    )
      onLive({
        championId: seen.championId,
        gameStartTime: seen.gameStartTime,
        profileId: seen.profileId,
      })
  }, [seen?.championId, seen?.gameStartTime])
  // Seen before and gone now: the game is over, straight to the reflection.
  const misses = useRef(0)
  useEffect(() => {
    if (!live.checks) return
    if (seen) misses.current = 0
    else if (game.live && !live.error) {
      misses.current += 1
      if (liveGameOver(game.live, misses.current)) onFinished()
    }
  }, [live.checks])
  // Without a live game to watch (no spectator access, or the tab was asleep),
  // the match turning up in your history after you come back says it's over.
  const latest = useRef(game)
  latest.current = game
  const claimedKey = [...claimed].join(',')
  useEffect(() => {
    if (!profiles?.length) return
    let active = true
    let lastLook = 0
    const look = async () => {
      const at = Date.now()
      if (document.visibilityState !== 'visible' || at - lastLook < 2 * 60000) return
      if (at - Date.parse(latest.current.startedAt) < 12 * 60000) return
      lastLook = at
      const entry = latest.current
      const found = findPlayedGame(
        await syncedGames(league, playedOn(profiles, entry.live)),
        entry,
        claimed,
      )
      // With the live game seen, only that game ending counts.
      if (!active || !found || (entry.live && found.player.championId !== entry.live.championId))
        return
      onFinished(matchSnapshot(found, found.profileId))
    }
    const onVisible = () => void look().catch(() => {})
    onVisible()
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(onVisible, 3 * 60000)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [league, profiles, claimedKey])

  const notes = [
    ...(carryIn ? [{ label: 'From your last session', text: carryIn }] : []),
    ...(previous ? [{ label: 'You said after the last game', text: previous }] : []),
  ]
  return (
    <div className="play-stage" key="playing">
      <span className="eyebrow">
        GAME {number} OF {total} · YOUR FOCUS
      </span>
      <div className="play-focus">
        <h1>{focus.title}</h1>
        {focus.details && <p>{focus.details}</p>}
      </div>
      {notes.map((n) => (
        <div className="play-carry" key={n.label}>
          <span className="play-label">{n.label}</span>
          <p>{n.text}</p>
        </div>
      ))}
      <div className="play-live" role="status">
        <span className={`live-dot ${seen ? '' : 'idle'}`} aria-hidden="true" />
        {seen ? (
          <span>
            In game <LiveChampion id={seen.championId} />
            {seen.gameStartTime
              ? ` · ${minutesSince(seen.gameStartTime, now)} min`
              : ' · loading in'}
          </span>
        ) : !league.liveGame || (profiles && !profiles.length) ? (
          <span>Good luck. Come back here when the game ends.</span>
        ) : live.error ? (
          <span>Couldn’t check for your game. Come back here when it ends.</span>
        ) : game.live ? (
          <span>Checking whether your game has finished…</span>
        ) : (
          <span>Waiting for your game to start. This page notices when it ends.</span>
        )}
      </div>
      <div className="play-actions">
        <button className="button play-go" onClick={() => onFinished()}>
          Game over, reflect now
          <ArrowRight size={16} />
        </button>
      </div>
    </div>
  )
}

function LiveChampion({ id }: { id: number }) {
  return (
    <span className="play-live-champ">
      <Champion id={id} name="Your champion" size={18} />
    </span>
  )
}

// ——— Reflect: one question at a time ———

type Step = { kind: 'focus' } | { kind: 'prompt'; prompt: Prompt } | { kind: 'wrap' }

/** Finds the match you just played, syncing until Riot has it. */
function useFoundMatch(
  league: LeagueRepository,
  profiles: LeagueProfile[] | null,
  game: PlayGame,
  claimed: Set<string>,
  onFound: (match: PlayGame['match']) => void,
) {
  const [status, setStatus] = useState<'idle' | 'looking' | 'waiting' | 'failed'>('idle')
  const [attempt, setAttempt] = useState(0)
  const claimedKey = [...claimed].join(',')
  useEffect(() => {
    if (game.match || !profiles?.length) return
    let active = true
    let timer: number | undefined
    ;(async () => {
      setStatus('looking')
      const games = await syncedGames(league, playedOn(profiles, game.live))
      if (!active) return
      const found = findPlayedGame(games, game, claimed)
      if (found) return onFound(matchSnapshot(found, found.profileId))
      if (attempt < 6) {
        setStatus('waiting')
        timer = window.setTimeout(() => active && setAttempt((n) => n + 1), 45000)
      } else setStatus('failed')
    })().catch(() => active && setStatus('failed'))
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [league, profiles, game.match, attempt, claimedKey])
  return { status, retry: () => setAttempt((n) => n + 1) }
}

function ReflectStage({
  number,
  focus,
  postGame,
  game,
  claimed,
  league,
  profiles,
  recordings,
  lastOfSession,
  onChange,
}: {
  number: number
  focus: Focus
  postGame: string[]
  game: PlayGame
  claimed: Set<string>
  league: LeagueRepository
  profiles: LeagueProfile[] | null
  recordings: Record<string, string>
  lastOfSession: boolean
  onChange(patch: Partial<PlayGame>, now?: boolean): void
}) {
  const reflection: Reflection = game.reflection ?? { answers: [] }
  const setReflection = (patch: Partial<Reflection>, now = false) =>
    onChange({ reflection: { ...reflection, ...patch } }, now)
  const found = useFoundMatch(league, profiles, game, claimed, (match) => onChange({ match }, true))
  const [picking, setPicking] = useState(false)
  const [index, setIndex] = useState(0)
  const stage = useRef<HTMLDivElement>(null)
  // Keep keys working (1–5, ⌘ Enter) without a focus ring that looks like a choice.
  useEffect(() => {
    if (index === 0) stage.current?.focus({ preventScroll: true })
  }, [index])

  // The extra question is chosen once you reach it, then kept with its answer.
  const saved = reflection.answers.find((a) => !corePrompts.some((p) => p.id === a.id))
  const deeper = useMemo(
    () => deeperPrompt(game.match, reflection.focusRating),
    [game.match, reflection.focusRating],
  )
  const extra: Prompt =
    saved && saved.id !== deeper.id ? { id: saved.id, question: saved.prompt, hint: '' } : deeper
  const steps: Step[] = [
    { kind: 'focus' },
    ...corePrompts.map((prompt) => ({ kind: 'prompt' as const, prompt })),
    { kind: 'prompt', prompt: extra },
    { kind: 'wrap' },
  ]
  const step = steps[index]
  const answerFor = (id: string) => reflection.answers.find((a) => a.id === id)?.text ?? ''
  const setAnswer = (prompt: Prompt, text: string) => {
    const others = reflection.answers.filter(
      (a) =>
        a.id !== prompt.id && (prompt.id !== extra.id || corePrompts.some((p) => p.id === a.id)),
    )
    const next: Answer[] = [...others, { id: prompt.id, prompt: prompt.question, text }]
    setReflection({ answers: next })
  }
  const canContinue = step.kind !== 'focus' || reflection.focusRating !== undefined
  const last = index === steps.length - 1
  const forward = () => {
    if (!canContinue) return
    if (last) {
      onChange({ reflection, reflectedAt: new Date().toISOString() }, true)
      return
    }
    setIndex(index + 1)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      forward()
    } else if (
      step.kind === 'focus' &&
      /^[1-5]$/.test(e.key) &&
      !(e.target instanceof HTMLTextAreaElement)
    ) {
      e.preventDefault()
      setReflection({ focusRating: Number(e.key) })
    }
  }
  const empty =
    step.kind === 'prompt'
      ? !answerFor(step.prompt.id).trim()
      : step.kind === 'wrap'
        ? !reflection.mental && !reflection.next?.trim()
        : false

  return (
    <div className="play-stage reflect" ref={stage} tabIndex={-1} onKeyDown={onKey}>
      <div className="reflect-head">
        <span className="eyebrow">GAME {number} · REFLECTION</span>
        <div className="reflect-progress" aria-label={`Question ${index + 1} of ${steps.length}`}>
          {steps.map((_, i) => (
            <i key={i} className={i < index ? 'done' : i === index ? 'now' : ''} />
          ))}
        </div>
      </div>

      {game.match ? (
        <GameCard
          match={game.match}
          recordingId={recordings[game.match.matchId]}
          compact
          actions={
            <button className="text-link" onClick={() => setPicking(true)}>
              Not this game?
            </button>
          }
        />
      ) : (
        <div className="reflect-finding" role="status">
          {found.status === 'failed' ? (
            <>
              <span>Couldn’t find this game in your match history yet.</span>
              <button className="text-link" onClick={found.retry}>
                <RefreshCw size={13} /> Try again
              </button>
            </>
          ) : !profiles || profiles.length ? (
            <>
              <LoaderCircle size={14} className="spin" />
              <span>
                {found.status === 'waiting'
                  ? 'Riot hasn’t listed the game yet. Start reflecting; it’ll appear here.'
                  : 'Finding your game…'}
              </span>
            </>
          ) : (
            <span>Connect a League account on Home to see your game here.</span>
          )}
          {profiles && profiles.length > 0 && (
            <button className="text-link" onClick={() => setPicking(true)}>
              Pick it
            </button>
          )}
        </div>
      )}

      {game.match?.remake && (
        <div className="play-stop reflect-remake">
          <span>This game was remade, so it doesn’t count towards the session.</span>
          <button
            className="button button-small"
            onClick={() =>
              onChange({ skipped: 'remake', reflectedAt: new Date().toISOString() }, true)
            }
          >
            Skip it
          </button>
        </div>
      )}

      <div className="reflect-step" key={index}>
        {step.kind === 'focus' ? (
          <>
            <h2 className="reflect-question">How well did you stick to your focus?</h2>
            <p className="reflect-focus">
              <Target size={14} aria-hidden="true" />
              {focus.title}
            </p>
            <div className="reflect-scale" role="radiogroup" aria-label="Focus rating">
              {focusScale.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  role="radio"
                  aria-checked={reflection.focusRating === s.value}
                  aria-label={`${s.value}: ${s.label}`}
                  className={reflection.focusRating === s.value ? 'selected' : ''}
                  onClick={() => setReflection({ focusRating: s.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && reflection.focusRating !== undefined) {
                      e.preventDefault()
                      forward()
                    }
                  }}
                >
                  <b>{s.value}</b>
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
            <p className="reflect-hint">
              Judge the process, not the result: a loss where you kept to it scores higher than a
              win where you didn’t.
            </p>
            <label className="reflect-sub">
              <span>Where did it click, or slip? (optional)</span>
              <textarea
                rows={2}
                maxLength={textMax}
                value={reflection.focusNote ?? ''}
                onChange={(e) => setReflection({ focusNote: e.target.value })}
              />
            </label>
          </>
        ) : step.kind === 'prompt' ? (
          <>
            <h2 className="reflect-question">{step.prompt.question}</h2>
            {step.prompt.hint && <p className="reflect-hint">{step.prompt.hint}</p>}
            {step.prompt.why && <p className="reflect-why">Asked because: {step.prompt.why}</p>}
            <textarea
              className="reflect-answer"
              rows={5}
              autoFocus
              maxLength={textMax}
              aria-label={step.prompt.question}
              value={answerFor(step.prompt.id)}
              onChange={(e) => setAnswer(step.prompt, e.target.value)}
            />
            {step.prompt.id === 'wrong' && postGame.length > 0 && (
              <details className="reflect-postgame">
                <summary>Your post-game objectives</summary>
                <ul>
                  {postGame.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : (
          <>
            <h2 className="reflect-question">How was your mental?</h2>
            <div className="reflect-mental" role="radiogroup" aria-label="Mental">
              {mentalStates.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={reflection.mental === m.value}
                  className={`${m.value} ${reflection.mental === m.value ? 'selected' : ''}`}
                  onClick={() => setReflection({ mental: m.value })}
                >
                  <strong>{m.label}</strong>
                  <small>{m.hint}</small>
                </button>
              ))}
            </div>
            <label className="reflect-sub next">
              <span>{lastOfSession ? 'Next time, I will…' : 'Next game, I will…'}</span>
              <input
                maxLength={300}
                value={reflection.next ?? ''}
                placeholder="One specific thing, e.g. ping and back off when the jungler is missing"
                onChange={(e) => setReflection({ next: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    forward()
                  }
                }}
              />
            </label>
          </>
        )}
      </div>

      <div className="reflect-nav">
        <button
          className="button secondary"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          <ArrowLeft size={15} /> Back
        </button>
        <span className="reflect-keys" aria-hidden="true">
          {step.kind === 'prompt'
            ? `${modKey} Enter to continue`
            : step.kind === 'focus'
              ? 'Press 1–5'
              : ''}
        </span>
        <button className="button" disabled={!canContinue} onClick={forward}>
          {last ? 'Finish reflection' : empty ? 'Skip' : 'Continue'}
          {!last && <ArrowRight size={15} />}
        </button>
      </div>

      {picking && (
        <AddGameDialog
          repository={league}
          title="Which game was it?"
          added={claimed}
          onAdd={(g, profileId) => {
            onChange({ match: matchSnapshot(g, profileId) }, true)
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

// ——— Between games: the focus again, then a deliberate start ———

function BetweenStage({
  number,
  total,
  focus,
  games,
  onStart,
  onEnd,
}: {
  number: number
  total: number
  focus: Focus
  games: PlayGame[]
  onStart(): void
  onEnd(): void
}) {
  const previous = countedGames(games).at(-1)
  const stop = stopReason(games)
  return (
    <div className="play-stage">
      <span className="eyebrow">
        NEXT: GAME {number} OF {total}
      </span>
      <h1 className="play-title">Before game {number}</h1>
      <div className="play-focus small">
        <span className="play-label">Your focus</span>
        <h2>{focus.title}</h2>
        {focus.details && <p>{focus.details}</p>}
      </div>
      {previous?.reflection?.next?.trim() && (
        <div className="play-carry">
          <span className="play-label">You said after the last game</span>
          <p>{previous.reflection.next}</p>
        </div>
      )}
      {stop && <div className="play-stop">{stop}</div>}
      <div className="play-actions">
        <button className={`button ${stop ? 'secondary' : ''} play-go`} onClick={onStart}>
          I’m ready, start game {number}
          <ArrowRight size={16} />
        </button>
        <button className={stop ? 'button' : 'text-link'} onClick={onEnd}>
          End the session here
        </button>
      </div>
    </div>
  )
}

// ——— Close: what you learned, and what happens to the focus ———

function ClosingStage({
  focus,
  draft,
  objectives,
  onChange,
  onAnotherGame,
  onFinish,
  onDone,
}: {
  focus: Focus
  draft: SessionDraft
  objectives: ObjectivesRepository
  onChange(closing: SessionDraft['closing']): void
  onAnotherGame?: () => void
  onFinish(): Promise<boolean>
  onDone(): void
}) {
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState('')
  const closing = draft.closing
  const avg = averageFocus(draft.games)
  const finish = async () => {
    setFinishing(true)
    setError('')
    // The session is saved as ended first, so a failed save changes nothing else.
    if (!(await onFinish())) {
      setError('Couldn’t finish the session. Your answers are still here; try again.')
      setFinishing(false)
      return
    }
    // Already archived or removed elsewhere is fine: the session has ended.
    if (closing.verdict === 'habit' && focus.objectiveId)
      await objectives.change({ action: 'archive', id: focus.objectiveId }).catch(() => {})
    onDone()
  }
  return (
    <div className="play-stage closing">
      <span className="eyebrow">SESSION REVIEW</span>
      <h1 className="play-title">How did the session go?</h1>
      <SessionGames games={countedGames(draft.games)} />
      {avg !== null && (
        <p className="closing-average">
          <FocusDots value={avg} /> Average focus {avg.toFixed(1)} of 5 on “{focus.title}”
        </p>
      )}

      <label className="reflect-sub">
        <span className="reflect-question small">What did you learn this session?</span>
        <textarea
          rows={4}
          autoFocus
          maxLength={textMax}
          placeholder="Patterns across games matter more than any one game."
          value={closing.learned ?? ''}
          onChange={(e) => onChange({ learned: e.target.value })}
        />
      </label>

      <div className="reflect-sub">
        <span className="reflect-question small">Where is “{focus.title}” now?</span>
        <div className="reflect-mental verdicts" role="radiogroup" aria-label="Focus progress">
          {verdicts.map((v) => (
            <button
              key={v.value}
              type="button"
              role="radio"
              aria-checked={closing.verdict === v.value}
              className={closing.verdict === v.value ? 'selected' : ''}
              onClick={() => onChange({ verdict: v.value })}
            >
              <strong>{v.label}</strong>
              <small>{v.value === 'habit' && !focus.objectiveId ? 'Done with it' : v.hint}</small>
            </button>
          ))}
        </div>
      </div>

      <label className="reflect-sub">
        <span className="reflect-question small">Next session, start with…</span>
        <input
          maxLength={300}
          placeholder="You’ll see this before your next session"
          value={closing.next ?? ''}
          onChange={(e) => onChange({ next: e.target.value })}
        />
      </label>

      {error && <div className="notice error">{error}</div>}
      <div className="play-actions">
        <button className="button play-go" disabled={finishing} onClick={() => void finish()}>
          {finishing && <LoaderCircle size={16} className="spin" />}
          Finish session
          <Check size={16} />
        </button>
        {onAnotherGame && (
          <button className="text-link" onClick={onAnotherGame}>
            Play one more game
          </button>
        )}
      </div>
    </div>
  )
}

function SessionGames({ games }: { games: PlayGame[] }) {
  return (
    <ol className="session-games">
      {games.map((g, i) => (
        <li
          key={g.id}
          className={g.match ? (g.match.remake ? 'remake' : g.match.win ? 'win' : 'loss') : ''}
        >
          {g.match ? (
            <Champion
              id={g.match.championId}
              name={championLabel(g.match.championName)}
              size={32}
            />
          ) : (
            <span className="session-game-number">{i + 1}</span>
          )}
          <span>
            <strong>
              {g.match
                ? `${g.match.remake ? 'Remake' : g.match.win ? 'Win' : 'Loss'} · ${g.match.kills}/${g.match.deaths}/${g.match.assists}`
                : `Game ${i + 1}`}
            </strong>
            <small>
              {g.reflection?.focusRating ? `Focus ${g.reflection.focusRating}/5` : 'Not rated'}
              {g.reflection?.mental &&
                ` · ${mentalStates.find((m) => m.value === g.reflection!.mental)?.label}`}
            </small>
          </span>
        </li>
      ))}
    </ol>
  )
}

// ——— A finished session, read back ———

export function PlaySessionView({
  id,
  repository = playRepository,
  league = leagueRepository,
}: {
  id: string
  repository?: PlayRepository
  league?: LeagueRepository
}) {
  const { sessions, error } = useSessions(repository)
  const [recordings, setRecordings] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  useEffect(() => {
    league
      .matchRecordings?.()
      .then((map) => setRecordings(map ?? {}))
      .catch(() => {})
  }, [league])
  const session = sessions?.find((s) => s.id === id)
  useEffect(() => {
    if (session?.status === 'active') window.location.replace('#/play')
  }, [session?.status])
  if (error) return <div className="notice error">{error}</div>
  if (!sessions || session?.status === 'active') return <Loading>Loading session…</Loading>
  if (!session)
    return (
      <section className="play-page">
        <a className="text-link" href="#/play">
          <ArrowLeft size={14} /> Play
        </a>
        <p className="blocks-empty">This session doesn’t exist.</p>
      </section>
    )
  const remove = async () => {
    setDeleting(true)
    try {
      await repository.remove(session.id)
      window.location.hash = '/play'
    } catch (e) {
      setDeleteError((e as Error).message)
      setDeleting(false)
      setConfirm(false)
    }
  }
  const avg = averageFocus(session.games)
  const verdict = verdicts.find((v) => v.value === session.closing.verdict)
  const games = countedGames(session.games)
  return (
    <section className="play-page summary">
      <a className="text-link" href="#/play">
        <ArrowLeft size={14} /> Play
      </a>
      <header className="play-head">
        <span className="eyebrow">SESSION · {dateLabel(session.createdAt).toUpperCase()}</span>
        <h1>{session.brief.focus.title}</h1>
        <p className="play-lede">
          {plural(games.length, 'game')}
          {avg !== null && ` · average focus ${avg.toFixed(1)} of 5`}
          {verdict && ` · ${verdict.label.toLowerCase()}`}
        </p>
      </header>
      {deleteError && <div className="notice error">{deleteError}</div>}

      {(session.closing.learned?.trim() || session.closing.next?.trim()) && (
        <div className="play-block">
          {session.closing.learned?.trim() && (
            <div className="summary-answer">
              <span className="play-label">What I learned</span>
              <p>{session.closing.learned}</p>
            </div>
          )}
          {session.closing.next?.trim() && (
            <div className="summary-answer">
              <span className="play-label">Next session, start with</span>
              <p>{session.closing.next}</p>
            </div>
          )}
        </div>
      )}

      {games.map((g, i) => (
        <article className="summary-game" key={g.id}>
          {g.match ? (
            <GameCard match={g.match} recordingId={recordings[g.match.matchId]} />
          ) : (
            <h2 className="summary-game-title">Game {i + 1}</h2>
          )}
          <div className="summary-reflection">
            {g.reflection?.focusRating !== undefined && (
              <div className="summary-answer">
                <span className="play-label">Focus</span>
                <p>
                  <FocusDots value={g.reflection.focusRating} />{' '}
                  {focusScale.find((s) => s.value === g.reflection!.focusRating)?.label}
                  {g.reflection.mental &&
                    ` · ${mentalStates.find((m) => m.value === g.reflection!.mental)?.label}`}
                </p>
                {g.reflection.focusNote?.trim() && <p>{g.reflection.focusNote}</p>}
              </div>
            )}
            {g.reflection?.answers
              .filter((a) => a.text.trim())
              .map((a) => (
                <div className="summary-answer" key={a.id}>
                  <span className="play-label">{a.prompt}</span>
                  <p>{a.text}</p>
                </div>
              ))}
            {g.reflection?.next?.trim() && (
              <div className="summary-answer">
                <span className="play-label">
                  {i === games.length - 1 ? 'Next time, I will' : 'Next game, I will'}
                </span>
                <p>{g.reflection.next}</p>
              </div>
            )}
            {!g.reflectedAt && <p className="blocks-empty">Not reflected on.</p>}
          </div>
        </article>
      ))}

      <div className="summary-footer">
        <button className="text-link danger-link" onClick={() => setConfirm(true)}>
          <Trash2 size={14} /> Delete session
        </button>
      </div>
      {confirm && (
        <Dialog title="Delete this session?" onClose={() => !deleting && setConfirm(false)}>
          <p className="dialog-intro">Its games and reflections will be removed for good.</p>
          <div className="dialog-actions">
            <button
              className="button secondary"
              onClick={() => setConfirm(false)}
              disabled={deleting}
            >
              Cancel
            </button>
            <button className="button danger" onClick={() => void remove()} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete session'}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
