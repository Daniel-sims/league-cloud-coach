import { rpc } from './supabase'
import { riotRequest } from './league-repository'
import type { ClockAnchor, ReviewPayload } from './review-timeline'
import { ownerObjectives, sharedObjectives, type ObjectivesRepository } from './objectives'

export type CommentKind = 'comment' | 'question' | 'mindset'
export const commentKinds: { kind: CommentKind; name: string; prompt: string }[] = [
  { kind: 'comment', name: 'Comment', prompt: 'What do you notice here?' },
  { kind: 'question', name: 'Question', prompt: 'What would you like to ask about this moment?' },
  { kind: 'mindset', name: 'Mindset', prompt: 'What was going through your head at this point?' },
]
export type CommentEvent = { id: string; matchId: string; gameMs: number; label: string }
export type ReviewComment = {
  event?: CommentEvent | null
  id: string
  videoMs: number
  kind: CommentKind
  body: string
  role: 'owner' | 'coach'
  author: string | null
  mine: boolean
  createdAt: string
  updatedAt: string
}
export type KeyMoment = { id: string; videoMs: number; note: string }
export type ReviewData = {
  moments?: KeyMoment[]
  matchId: string | null
  review: ReviewPayload | null
  syncedAt: string | null
  anchor: ClockAnchor | null
  comments: ReviewComment[]
  captures?: ReviewCapture[]
}
export type ReviewCapture = {
  id: string
  videoMs: number
  body: string
  role: 'owner' | 'coach'
  author: string | null
  mine: boolean
  createdAt: string
}
export type CaptureInput = { videoMs: number; image: string; body: string }
export type CommentInput = {
  videoMs: number
  kind: CommentKind
  body: string
  event?: CommentEvent
}

export type CompletedReview = {
  id: string
  body: string
  role: 'owner' | 'coach'
  author: string | null
  completedAt: string
  mine: boolean
}
export type GuestDraft = { id: string; author: string | null; body: string; updatedAt: string }
export type ReviewNotes = {
  draft: { body: string; version: number; author: string | null } | null
  reviews: CompletedReview[]
  /** Owner only: every guest's running notes, read-only, to follow a live review. */
  guestDrafts?: GuestDraft[]
}
export type NotesInput = { body: string; version: number; complete: boolean; author?: string }

/// What the review panel can do. Owner-only capabilities are absent for guests.
export interface ReviewRepository {
  role: 'owner' | 'coach'
  /** Set when the link belongs to a named guest; the owner chose this name. */
  guestName?: string
  /** The player's learning objectives, read and set during the review. */
  objectives?: ObjectivesRepository
  addMoment?(videoMs: number, note: string): Promise<void>
  updateMoment?(id: string, note: string): Promise<void>
  deleteMoment?(id: string): Promise<void>
  loadNotes?(): Promise<ReviewNotes | null>
  saveNotes?(input: NotesInput): Promise<ReviewNotes>
  load(): Promise<ReviewData | null>
  /** Notes arrive with every `load`; this hands them on. Returns an unsubscribe. */
  onNotes?(listener: (notes: ReviewNotes) => void): () => void
  addComment(input: CommentInput, authorName?: string): Promise<void>
  updateComment(id: string, input: Omit<CommentInput, 'videoMs'>): Promise<void>
  deleteComment(id: string): Promise<void>
  setAnchor?(anchor: ClockAnchor | null): Promise<void>
  attachMatch?(profileId: string, matchId: string): Promise<void>
  detachMatch?(): Promise<void>
  addCapture?(input: CaptureInput, authorName?: string): Promise<void>
  getCapture?(id: string): Promise<string>
  deleteCapture?(id: string): Promise<void>
}

// The stored match payload (~45 KB) rarely changes, but the review is polled
// every few seconds for comments. Each repository keeps the payload it has and
// tells the server its version; an unchanged payload is left out of the reply.
type ReviewReply = ReviewData & {
  reviewVersion?: string | null
  reviewUnchanged?: boolean
  notes?: ReviewNotes
}
function reviewPayloadCache() {
  let version: string | null = null
  let payload: ReviewData['review'] = null
  return {
    version: () => version,
    merge(reply: ReviewReply | null): ReviewData | null {
      if (!reply) return null
      const { reviewVersion, reviewUnchanged, notes: _notes, ...data } = reply
      if (reviewUnchanged) return { ...data, review: payload }
      version = reviewVersion ?? null
      payload = data.review ?? null
      return data
    },
  }
}

// One poll carries the review and the notes. Notes read before or during a save
// would put the old text and version back, so those are dropped.
function notesFeed() {
  const listeners = new Set<(notes: ReviewNotes) => void>()
  let saves = 0
  return {
    onNotes(listener: (notes: ReviewNotes) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async saving<T>(work: () => Promise<T>): Promise<T> {
      saves++
      try {
        return await work()
      } finally {
        saves++
      }
    },
    async poll(load: () => Promise<ReviewReply | null>) {
      const before = saves
      const reply = await load()
      if (reply?.notes && before === saves && before % 2 === 0)
        for (const listener of listeners) listener(reply.notes)
      return reply
    },
  }
}

export function ownerReview(recordingId: string): ReviewRepository {
  const cache = reviewPayloadCache()
  const feed = notesFeed()
  return {
    role: 'owner',
    objectives: ownerObjectives,
    loadNotes: () => rpc<ReviewNotes>('get_recording_notes', { p_id: recordingId }),
    onNotes: feed.onNotes,
    saveNotes: ({ body, version, complete }) =>
      feed.saving(() =>
        rpc<ReviewNotes>('save_recording_notes', {
          p_id: recordingId,
          p_body: body,
          p_version: version,
          p_complete: complete,
        }),
      ),
    addMoment: async (videoMs, note) => {
      await rpc('add_recording_moment', { p_id: recordingId, p_video_ms: videoMs, p_note: note })
    },
    updateMoment: (id, note) => rpc('update_recording_moment', { p_moment: id, p_note: note }),
    deleteMoment: (id) => rpc('delete_recording_moment', { p_moment: id }),
    load: async () =>
      cache.merge(
        await feed.poll(() =>
          rpc<ReviewReply>('get_recording_live', {
            p_id: recordingId,
            p_review_version: cache.version(),
          }),
        ),
      ),
    addCapture: async ({ videoMs, image, body }) => {
      await rpc('add_recording_capture', {
        p_recording: recordingId,
        p_video_ms: videoMs,
        p_image: image,
        p_body: body,
      })
    },
    getCapture: (id) => rpc<string>('get_recording_capture', { p_capture: id }),
    deleteCapture: (id) => rpc('delete_recording_capture', { p_capture: id }),
    addComment: ({ videoMs, kind, body, event }) =>
      rpc(event ? 'add_recording_event_comment' : 'add_recording_comment', {
        p_id: recordingId,
        p_video_ms: videoMs,
        p_kind: kind,
        p_body: body,
        ...(event ? { p_event: event } : {}),
      }),
    updateComment: (id, { kind, body }) =>
      rpc('update_recording_comment', { p_comment: id, p_kind: kind, p_body: body }),
    deleteComment: (id) => rpc('delete_recording_comment', { p_comment: id }),
    setAnchor: (anchor) =>
      rpc('set_recording_anchor', {
        p_id: recordingId,
        p_game_time: anchor?.gameTimeSeconds ?? null,
        p_video_offset: anchor?.videoOffsetSeconds ?? null,
      }),
    attachMatch: (profileId, matchId) =>
      riotRequest({ action: 'review-timeline', recordingId, profileId, matchId }),
    detachMatch: () => rpc('detach_recording_timeline', { p_id: recordingId }),
  }
}

export function sharedReview(
  token: string,
  guest?: { name: string; key: string } | null,
): ReviewRepository {
  // A named guest's identity belongs to the link, not the browser.
  const key = guest?.key ?? authorKey()
  const cache = reviewPayloadCache()
  const feed = notesFeed()
  return {
    role: 'coach',
    ...(guest ? { guestName: guest.name } : {}),
    objectives: sharedObjectives(token, key, () => guest?.name ?? savedCoachName()),
    loadNotes: () => rpc<ReviewNotes>('get_shared_notes', { p_token: token, p_author_key: key }),
    onNotes: feed.onNotes,
    saveNotes: ({ body, version, complete, author }) =>
      feed.saving(() =>
        rpc<ReviewNotes>('save_shared_notes', {
          p_token: token,
          p_author_key: key,
          p_author_name: author,
          p_body: body,
          p_version: version,
          p_complete: complete,
        }),
      ),
    load: async () =>
      cache.merge(
        await feed.poll(() =>
          rpc<ReviewReply | null>('get_shared_live', {
            p_token: token,
            p_author_key: key,
            p_review_version: cache.version(),
          }),
        ),
      ),
    addCapture: async ({ videoMs, image, body }, authorName) => {
      await rpc('add_recording_capture', {
        p_token: token,
        p_author_key: key,
        p_author_name: authorName,
        p_video_ms: videoMs,
        p_image: image,
        p_body: body,
      })
    },
    getCapture: (id) => rpc<string>('get_recording_capture', { p_capture: id, p_token: token }),
    deleteCapture: (id) =>
      rpc('delete_recording_capture', { p_capture: id, p_token: token, p_author_key: key }),
    addComment: ({ videoMs, kind, body, event }, authorName) =>
      rpc(event ? 'add_shared_event_comment' : 'add_shared_comment', {
        p_token: token,
        p_author_key: key,
        p_author_name: authorName,
        p_video_ms: videoMs,
        p_kind: kind,
        p_body: body,
        ...(event ? { p_event: event } : {}),
      }),
    updateComment: (id, { kind, body }) =>
      rpc('update_shared_comment', {
        p_token: token,
        p_author_key: key,
        p_comment: id,
        p_kind: kind,
        p_body: body,
      }),
    deleteComment: (id) =>
      rpc('delete_shared_comment', { p_token: token, p_author_key: key, p_comment: id }),
  }
}

// A coach's comments belong to the browser that wrote them. The key never
// leaves as anything but a database hash; losing it only loses edit rights.
const keyStorage = 'league-cloud-coach-author-key'
const nameStorage = 'league-cloud-coach-coach-name'
let memoryKey: string | undefined
function randomKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}
export function authorKey(): string {
  try {
    const saved = localStorage.getItem(keyStorage)
    if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved
    const key = randomKey()
    localStorage.setItem(keyStorage, key)
    return key
  } catch {
    return (memoryKey ??= randomKey())
  }
}
export function savedCoachName(): string {
  try {
    return localStorage.getItem(nameStorage) ?? ''
  } catch {
    return ''
  }
}
export function saveCoachName(name: string) {
  try {
    localStorage.setItem(nameStorage, name)
  } catch {
    // Name is a convenience; the comment itself carries it.
  }
}
