import { rpc } from './supabase'
import { cs, remake, type Game, type Participant } from './league'

// A compact copy of the game as played, so a session still reads right if the match cache changes.
export interface GameSnapshot {
  matchId: string
  profileId: string
  championId: number
  championName: string
  opponentName?: string
  kills: number
  deaths: number
  assists: number
  win: boolean
  remake: boolean
  queueId: number
  gameCreation: number
  gameDuration: number
  gameVersion?: string
  role?: string
  champLevel?: number
  cs?: number
  gold?: number
  damage?: number
  vision?: number
  teamKills?: number
  items?: number[]
  allies?: SnapshotPlayer[]
  enemies?: SnapshotPlayer[]
}

export interface SnapshotPlayer {
  championId: number
  championName: string
  role: string
  you?: boolean
  lane?: boolean
}

const teamPlayer = (p: Participant, extra: Partial<SnapshotPlayer> = {}): SnapshotPlayer => ({
  championId: p.championId,
  championName: p.championName,
  role: p.teamPosition,
  ...extra,
})

export const matchSnapshot = (game: Game, profileId: string): GameSnapshot => ({
  matchId: game.id,
  profileId,
  championId: game.player.championId,
  championName: game.player.championName,
  ...(game.opponent ? { opponentName: game.opponent.championName } : {}),
  kills: game.player.kills,
  deaths: game.player.deaths,
  assists: game.player.assists,
  win: game.player.win,
  remake: remake(game),
  queueId: game.queueId,
  gameCreation: game.gameCreation,
  gameDuration: game.gameDuration,
  gameVersion: game.gameVersion,
  role: game.player.teamPosition,
  champLevel: game.player.champLevel,
  cs: cs(game.player),
  gold: game.player.goldEarned,
  damage: game.player.totalDamageDealtToChampions,
  vision: game.player.visionScore,
  teamKills: game.allies.reduce((n, p) => n + p.kills, 0),
  items: [
    game.player.item0,
    game.player.item1,
    game.player.item2,
    game.player.item3,
    game.player.item4,
    game.player.item5,
    game.player.item6,
  ],
  allies: game.allies.map((p) => teamPlayer(p, p === game.player ? { you: true } : {})),
  enemies: game.participants
    .filter((p) => p.teamId !== game.player.teamId)
    .map((p) => teamPlayer(p, p === game.opponent ? { lane: true } : {})),
})

export interface Focus {
  /** The learning objective it came from; null for a focus typed just for this session. */
  objectiveId: string | null
  title: string
  details: string
}
export interface Brief {
  focus: Focus
  /** Post-game objectives at the start, to keep in mind while reflecting. */
  postGame: string[]
  /** The last session's "next session" note, copied in by the server. */
  carryIn: string
}
export type Mental = 'focused' | 'steady' | 'frustrated' | 'tilted'
export interface Answer {
  id: string
  /** Stored with the answer, so old sessions read right if the questions change. */
  prompt: string
  text: string
}
export interface Reflection {
  focusRating?: number
  focusNote?: string
  answers: Answer[]
  mental?: Mental
  next?: string
}
export interface PlayGame {
  id: string
  startedAt: string
  /** The live game seen while playing, to pick the right match afterwards. */
  live?: { championId: number; gameStartTime: number; profileId?: string }
  finishedAt?: string
  reflectedAt?: string
  match?: GameSnapshot
  reflection?: Reflection
  /** A remake: kept so its match isn't picked again, but it doesn't count as a game. */
  skipped?: 'remake'
}
export type Verdict = 'keep' | 'close' | 'habit'
export interface Closing {
  /** Set when you end before the planned number of games. */
  wrapUp?: boolean
  learned?: string
  verdict?: Verdict
  next?: string
}
export interface PlaySession {
  id: string
  status: 'active' | 'ended'
  brief: Brief
  plannedGames: number
  games: PlayGame[]
  closing: Closing
  revision: number
  createdAt: string
  updatedAt: string
  endedAt: string | null
}
export type SessionDraft = Pick<PlaySession, 'status' | 'plannedGames' | 'games' | 'closing'>

export interface PlayRepository {
  list(): Promise<PlaySession[]>
  start(brief: Omit<Brief, 'carryIn'>, plannedGames: number): Promise<PlaySession>
  save(id: string, revision: number, draft: SessionDraft): Promise<PlaySession>
  remove(id: string): Promise<void>
}

export const playRepository: PlayRepository = {
  list: () => rpc('list_play_sessions'),
  start: (brief, plannedGames) =>
    rpc('start_play_session', { p_brief: brief, p_planned_games: plannedGames }),
  save: (id, revision, draft) =>
    rpc('save_play_session', {
      p_id: id,
      p_revision: revision,
      p_status: draft.status,
      p_planned_games: draft.plannedGames,
      p_games: draft.games,
      p_closing: draft.closing,
    }),
  remove: (id) => rpc('delete_play_session', { p_id: id }),
}

export const maxGames = 10
export const textMax = 2000

/** `index` is the game's place in `games`; `number` is the one you see, remakes left out. */
export type Phase =
  | { kind: 'playing'; index: number; number: number }
  | { kind: 'reflecting'; index: number; number: number }
  | { kind: 'between'; index: number; number: number }
  | { kind: 'closing' }
  | { kind: 'ended' }

/** The games that count: everything but remakes. */
export const countedGames = (games: PlayGame[]) => games.filter((g) => !g.skipped)

/** Where the session is, from what's been saved: plan → play → reflect → … → close. */
export function phaseOf(session: SessionDraft): Phase {
  if (session.status === 'ended') return { kind: 'ended' }
  const index = session.games.length - 1
  const last = session.games[index]
  const counted = countedGames(session.games).length
  if (last && !last.finishedAt) return { kind: 'playing', index, number: counted }
  if (last && !last.reflectedAt) return { kind: 'reflecting', index, number: counted }
  if (session.closing.wrapUp || counted >= session.plannedGames) return { kind: 'closing' }
  return { kind: 'between', index: session.games.length, number: counted + 1 }
}

/**
 * Whether a check that found no live game means this one is over. One miss is
 * enough once the game is old enough to have ended (surrender opens at 15
 * minutes); before that, wait for a second miss so a hiccup doesn't end it.
 */
export function liveGameOver(
  live: NonNullable<PlayGame['live']>,
  misses: number,
  now = Date.now(),
): boolean {
  if (misses >= 2) return true
  return misses === 1 && live.gameStartTime > 0 && now - live.gameStartTime > 15 * 60000
}

/** Riot can still list the last game as live for a moment after it ends. */
export const sameLiveGame = (a: PlayGame['live'], b: PlayGame['live']) =>
  Boolean(
    a &&
    b &&
    a.championId === b.championId &&
    a.gameStartTime === b.gameStartTime &&
    a.gameStartTime > 0,
  )

export const focusScale: { value: number; label: string }[] = [
  { value: 1, label: 'Forgot about it' },
  { value: 2, label: 'Now and then' },
  { value: 3, label: 'About half the game' },
  { value: 4, label: 'Most of the game' },
  { value: 5, label: 'Every chance I had' },
]

export const mentalStates: { value: Mental; label: string; hint: string }[] = [
  { value: 'focused', label: 'Focused', hint: 'Clear-headed, playing my game' },
  { value: 'steady', label: 'Steady', hint: 'A few dips, but I recovered' },
  { value: 'frustrated', label: 'Frustrated', hint: 'It affected some decisions' },
  { value: 'tilted', label: 'Tilted', hint: 'Playing on emotion' },
]

export const verdicts: { value: Verdict; label: string; hint: string }[] = [
  { value: 'keep', label: 'Keep working on it', hint: 'Still needs deliberate attention' },
  { value: 'close', label: 'Nearly there', hint: 'Happening more often than not' },
  { value: 'habit', label: 'It’s a habit now', hint: 'Move it to past objectives' },
]

export interface Prompt {
  id: string
  question: string
  hint: string
  /** Why this question was picked, from the game itself. */
  why?: string
}

// An After Action Review, one question at a time: what went right, what went
// wrong, what else you could have done.
export const corePrompts: Prompt[] = [
  {
    id: 'well',
    question: 'What did you do well?',
    hint: 'Be specific: a moment, a decision or a habit you want to keep.',
  },
  {
    id: 'wrong',
    question: 'What went wrong?',
    hint: 'Pick the moment that cost the most. What happened, and what did you know at the time?',
  },
  {
    id: 'different',
    question: 'What could you have done differently?',
    hint: 'Not “played better”: the option you had, and why you didn’t take it.',
  },
]

const isSupport = (m: GameSnapshot) => m.role === 'UTILITY'

/** One more question, chosen from how the game actually went, with the reason shown. */
export function deeperPrompt(match: GameSnapshot | undefined, rating?: number): Prompt {
  if (rating !== undefined && rating <= 2)
    return {
      id: 'focus-slip',
      question: 'What pulled your attention away from your focus?',
      hint: 'When did you last think about it? What could remind you mid-game: a timer, a death, a back?',
      why: `You rated your focus ${rating} of 5.`,
    }
  if (!match || match.remake)
    return {
      id: 'replay',
      question: 'If you could replay one minute of this game, which would it be?',
      hint: 'What would you do in that minute, and what would you need to notice first?',
    }
  const minutes = Math.max(match.gameDuration / 60, 1)
  if (match.deaths >= 6)
    return {
      id: 'deaths',
      question: 'Pick one death. What were you hoping would happen?',
      hint: 'What did you know just before it: where the enemy jungler was, your cooldowns, your wave?',
      why: `You died ${match.deaths} times.`,
    }
  if (match.cs !== undefined && !isSupport(match) && minutes >= 15 && match.cs / minutes < 6)
    return {
      id: 'farm',
      question: 'Where did your farm go?',
      hint: 'Name a stretch where you weren’t last-hitting. What were you doing instead, and was it worth it?',
      why: `${(match.cs / minutes).toFixed(1)} CS a minute.`,
    }
  if (match.teamKills && match.teamKills >= 10) {
    const share = Math.round(((match.kills + match.assists) / match.teamKills) * 100)
    if (share < 35)
      return {
        id: 'presence',
        question: 'Your team fought without you a lot. Where were you?',
        hint: 'Was being elsewhere the right call each time? What told you a fight was coming?',
        why: `${share}% kill participation.`,
      }
  }
  if (!match.win)
    return {
      id: 'control',
      question: 'What part of this loss was in your control?',
      hint: 'One decision of yours, not your teammates’. What would you do with it next time?',
      why: 'A loss.',
    }
  return {
    id: 'punish',
    question: 'What did you get away with?',
    hint: 'Something that worked here but a stronger opponent would have punished.',
    why: 'A win.',
  }
}

/** A gentle reason to stop, from what you said and how the last games went. */
export function stopReason(all: PlayGame[]): string | null {
  const games = countedGames(all)
  const last = games.at(-1)
  if (last?.reflection?.mental === 'tilted')
    return 'You said you were tilted last game. Ending here keeps the next session clean.'
  const results = games.slice(-2).map((g) => g.match && !g.match.remake && !g.match.win)
  if (results.length === 2 && results.every(Boolean))
    return 'Two losses in a row. A break before the next one usually helps more than another queue.'
  return null
}

/**
 * The finished game this entry was: the earliest unclaimed game that started
 * after you began it (or, when the live game was seen, the one that matches it).
 */
export function findPlayedGame<T extends Game>(
  games: T[],
  entry: PlayGame,
  claimed: Set<string>,
): T | undefined {
  const candidates = games.filter((g) => !claimed.has(g.id))
  if (entry.live) {
    const near = candidates.filter(
      (g) =>
        g.player.championId === entry.live!.championId &&
        (entry.live!.gameStartTime === 0 ||
          Math.abs(g.gameCreation - entry.live!.gameStartTime) < 10 * 60000),
    )
    if (near.length) return near.sort((a, b) => a.gameCreation - b.gameCreation)[0]
  }
  // Champion select and loading take a few minutes before Riot's creation time.
  const from = Date.parse(entry.startedAt) - 10 * 60000
  return candidates
    .filter((g) => g.gameCreation >= from)
    .sort((a, b) => a.gameCreation - b.gameCreation)[0]
}

export const averageFocus = (games: PlayGame[]) => {
  const ratings = games.flatMap((g) =>
    g.reflection?.focusRating ? [g.reflection.focusRating] : [],
  )
  return ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null
}
