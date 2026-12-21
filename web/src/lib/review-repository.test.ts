import { beforeEach, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ rpc, supabase: null }))
import { ownerReview, sharedReview } from './review'

const notes = (body: string) => ({ draft: { body, version: 1, author: null }, reviews: [] })
const reply = (extra: object = {}) => ({
  matchId: 'EUW1_1',
  review: { version: 1 },
  reviewVersion: 'v1',
  syncedAt: null,
  anchor: null,
  comments: [],
  captures: [],
  notes: notes('Live'),
  ...extra,
})
beforeEach(() => rpc.mockReset())

it('polls the review, captures and notes in one call and keeps an unchanged payload', async () => {
  const repository = ownerReview('rec')
  const heard = vi.fn()
  repository.onNotes!(heard)
  rpc.mockResolvedValueOnce(reply())
  const first = await repository.load()
  expect(rpc.mock.calls).toEqual([['get_recording_live', { p_id: 'rec', p_review_version: null }]])
  expect(first).not.toHaveProperty('notes')
  expect(heard).toHaveBeenCalledWith(notes('Live'))
  const { review: _review, ...unchanged } = reply({ reviewUnchanged: true })
  rpc.mockResolvedValueOnce(unchanged)
  expect((await repository.load())!.review).toBe(first!.review)
  expect(rpc).toHaveBeenLastCalledWith('get_recording_live', {
    p_id: 'rec',
    p_review_version: 'v1',
  })
})

it('drops polled notes that a save has overtaken', async () => {
  const repository = ownerReview('rec')
  const heard = vi.fn()
  repository.onNotes!(heard)
  let answer!: (value: unknown) => void
  rpc.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  const poll = repository.load()
  rpc.mockResolvedValueOnce(notes('Saved'))
  await repository.saveNotes!({ body: 'Saved', version: 0, complete: false })
  answer(reply({ notes: notes('Before the save') }))
  await poll
  expect(heard).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce(reply({ notes: notes('Saved') }))
  await repository.load()
  expect(heard).toHaveBeenCalledWith(notes('Saved'))
})

it('returns null for a link that no longer works', async () => {
  rpc.mockResolvedValue(null)
  expect(await sharedReview('a'.repeat(64)).load()).toBeNull()
  expect(rpc.mock.calls[0][0]).toBe('get_shared_live')
})
