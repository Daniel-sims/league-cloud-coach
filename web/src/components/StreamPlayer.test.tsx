import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react'
import { StreamPlayer } from './StreamPlayer'
import { rapidStep, resetRapidStep } from './SeekControls'
import { streamRequest, StreamAccessError } from '../lib/supabase'
vi.mock('../lib/supabase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/supabase')>()
  return { ...actual, streamRequest: vi.fn(), viewerSession: () => 'b'.repeat(64) }
})
const lease = () => ({
  url: 'https://customer-test.cloudflarestream.com/first/manifest/video.m3u8',
  expiresAt: new Date(Date.now() + 300000).toISOString(),
  sessionExpiresAt: new Date(Date.now() + 7200000).toISOString(),
})
const destroy = vi.fn()
const loadSource = vi.fn()
const configs: { startPosition?: number }[] = []
vi.mock('hls.js', () => ({
  default: class {
    static isSupported() {
      return true
    }
    static Events = { ERROR: 'error' }
    config: { startPosition?: number }
    constructor(config: { startPosition?: number }) {
      this.config = config
      configs.push(config)
    }
    on() {}
    loadSource = loadSource
    attachMedia() {}
    destroy = destroy
  },
}))
beforeEach(() => {
  resetRapidStep()
  vi.useFakeTimers()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.mocked(streamRequest).mockResolvedValue(lease())
  configs.length = 0
  loadSource.mockClear()
  destroy.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
async function start() {
  render(<StreamPlayer shareToken={'a'.repeat(64)} title="Private game" />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }))
  })
}
it('does not claim or fetch media until the viewer explicitly starts', async () => {
  vi.mocked(streamRequest).mockClear()
  render(<StreamPlayer shareToken={'a'.repeat(64)} title="Private game" />)
  expect(streamRequest).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Private game')).not.toBeInTheDocument()
})
it('loads owner playback without claiming a guest session or requiring an extra action', async () => {
  vi.mocked(streamRequest).mockClear()
  await act(async () => {
    render(<StreamPlayer recordingId="owner-recording" title="My recording" />)
  })
  expect(streamRequest).toHaveBeenCalledExactlyOnceWith('owner', { recordingId: 'owner-recording' })
  expect(screen.getByLabelText('My recording')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start session' })).not.toBeInTheDocument()
})
it('plays an unlimited link straight away with no session or countdown', async () => {
  vi.mocked(streamRequest).mockClear()
  vi.mocked(streamRequest).mockResolvedValue({ ...lease(), sessionExpiresAt: null })
  await act(async () => {
    render(<StreamPlayer shareToken={'a'.repeat(64)} unlimited title="Open game" />)
  })
  expect(screen.queryByRole('button', { name: 'Start session' })).not.toBeInTheDocument()
  expect(streamRequest).toHaveBeenCalledExactlyOnceWith('start', {
    token: 'a'.repeat(64),
    session: expect.stringMatching(/^[a-f0-9]{64}$/),
  })
  expect(screen.getByLabelText('Open game')).toBeInTheDocument()
  await act(async () => {
    vi.advanceTimersByTime(250000)
  })
  expect(streamRequest).toHaveBeenLastCalledWith('renew', expect.anything())
  expect(screen.queryByText(/remaining/)).not.toBeInTheDocument()
})
it('opens a moment link at its time', async () => {
  configs.length = 0
  await act(async () => {
    render(<StreamPlayer shareToken={'a'.repeat(64)} unlimited startAt={95} title="Open game" />)
  })
  expect(configs[0].startPosition).toBe(95)
})
it('plays as soon as the video can, once', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  const play = vi.spyOn(media, 'play').mockResolvedValue()
  fireEvent.canPlay(media)
  fireEvent.canPlay(media)
  expect(play).toHaveBeenCalledOnce()
  expect(media.muted).toBe(false)
  expect(screen.queryByRole('button', { name: 'Unmute' })).not.toBeInTheDocument()
})
it('starts muted with an Unmute button when the browser refuses sound', async () => {
  await act(async () => {
    render(<StreamPlayer shareToken={'a'.repeat(64)} unlimited title="Open game" />)
  })
  const media = screen.getByLabelText('Open game') as HTMLVideoElement
  const play = vi
    .spyOn(media, 'play')
    .mockImplementation(() =>
      media.muted ? Promise.resolve() : Promise.reject(new DOMException('', 'NotAllowedError')),
    )
  await act(async () => {
    fireEvent.canPlay(media)
  })
  expect(play).toHaveBeenCalledTimes(2)
  expect(media.muted).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Unmute' }))
  expect(media.muted).toBe(false)
  expect(screen.queryByRole('button', { name: 'Unmute' })).not.toBeInTheDocument()
})
it('shows loading until media is ready and again when playback buffers', async () => {
  await start()
  const media = screen.getByLabelText('Private game')
  expect(screen.getByText('Loading video…')).toBeInTheDocument()
  fireEvent.loadedMetadata(media)
  expect(screen.getByText('Loading video…')).toBeInTheDocument()
  fireEvent.canPlay(media)
  expect(screen.queryByText('Loading video…')).not.toBeInTheDocument()
  fireEvent.waiting(media)
  expect(screen.getByText('Loading video…')).toBeInTheDocument()
  fireEvent.playing(media)
  expect(screen.queryByText('Loading video…')).not.toBeInTheDocument()
  fireEvent.waiting(media)
  fireEvent.error(media)
  expect(screen.queryByText('Loading video…')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Video playback failed')
})
it('reloads fresh segment signatures while preserving playback position on renewal', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  media.currentTime = 95
  vi.mocked(streamRequest).mockResolvedValue({
    ...lease(),
    url: 'https://customer-test.cloudflarestream.com/second/manifest/video.m3u8',
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(240000)
  })
  expect(streamRequest).toHaveBeenLastCalledWith('renew', {
    token: 'a'.repeat(64),
    session: 'b'.repeat(64),
  })
  expect(loadSource).toHaveBeenLastCalledWith(
    'https://customer-test.cloudflarestream.com/second/manifest/video.m3u8',
  )
  expect(configs[0].startPosition).toBe(95)
  media.currentTime = 0
  fireEvent.loadedMetadata(media)
  expect(media.currentTime).toBe(95)
  expect(destroy).not.toHaveBeenCalled()
})
it('unloads media when a revoked share cannot renew', async () => {
  await start()
  vi.mocked(streamRequest).mockRejectedValue(
    new StreamAccessError('Ask the owner for a new link.', 410),
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(240000)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('Ask the owner for a new link.')
  expect(destroy).toHaveBeenCalled()
})
it('unloads media at the absolute session deadline', async () => {
  vi.mocked(streamRequest).mockResolvedValue({
    ...lease(),
    sessionExpiresAt: new Date(Date.now() + 2000).toISOString(),
  })
  await start()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('two-hour session has ended')
  expect(destroy).toHaveBeenCalled()
})
it('does not repeatedly renew a lease that already reaches the session deadline', async () => {
  const end = new Date(Date.now() + 200000).toISOString()
  vi.mocked(streamRequest).mockClear()
  vi.mocked(streamRequest).mockResolvedValue({ ...lease(), expiresAt: end, sessionExpiresAt: end })
  await start()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(190000)
  })
  expect(streamRequest).toHaveBeenCalledTimes(1)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000)
  })
  expect(screen.getByRole('alert')).toHaveTextContent('two-hour session has ended')
})
it('seeks by 1, 10 or 30 seconds in both directions and overrides native arrow defaults', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  Object.defineProperty(media, 'duration', { configurable: true, value: 180 })
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })
  fireEvent.loadedMetadata(media)
  media.currentTime = 90
  expect(fireEvent.keyDown(media, { key: 'ArrowRight' })).toBe(false)
  expect(media.currentTime).toBe(91)
  fireEvent.keyDown(media, { key: 'ArrowLeft' })
  expect(media.currentTime).toBe(90)
  fireEvent.keyDown(media, { key: 'ArrowRight', shiftKey: true })
  expect(media.currentTime).toBe(100)
  fireEvent.keyDown(media, { key: 'ArrowLeft', shiftKey: true })
  expect(media.currentTime).toBe(90)
  media.playbackRate = 2
  fireEvent.keyDown(media, { key: 'ArrowRight', ctrlKey: true })
  expect(media.currentTime).toBe(120)
  fireEvent.keyDown(media, { key: 'ArrowLeft', ctrlKey: true, shiftKey: true })
  expect(media.currentTime).toBe(90)
  fireEvent.keyDown(media, { key: 'ArrowRight', metaKey: true })
  expect(media.currentTime).toBe(90)
  fireEvent.keyDown(media, { key: 'ArrowLeft', altKey: true })
  expect(media.currentTime).toBe(90)
  media.currentTime = 2
  fireEvent.keyDown(media, { key: 'ArrowLeft', ctrlKey: true })
  expect(media.currentTime).toBe(0)
  media.currentTime = 179
  fireEvent.keyDown(media, { key: 'ArrowRight', ctrlKey: true })
  expect(media.currentTime).toBe(180)
})
it('seeks from arrow keys pressed anywhere on the page and holds the frame while buffering', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  Object.defineProperty(media, 'duration', { configurable: true, value: 180 })
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })
  fireEvent.loadedMetadata(media)
  media.currentTime = 90
  fireEvent.keyDown(document.body, { key: 'ArrowRight' })
  expect(media.currentTime).toBe(91)
  fireEvent.loadedData(media)
  fireEvent.canPlay(media)
  fireEvent.waiting(media)
  expect(screen.queryByRole('status')).toBeNull()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
  const play = vi.spyOn(media, 'play').mockResolvedValue()
  fireEvent.keyDown(document.body, { key: ' ' })
  expect(play).toHaveBeenCalledOnce()
  const status = screen.getByRole('status')
  expect(status).toHaveClass('over-video')
  expect(status.querySelector('span')).toHaveClass('sr-only')
})
it("claims Space and arrows before a focused video's native controls, toggling once per press", async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  Object.defineProperty(media, 'duration', { configurable: true, value: 1800 })
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })
  fireEvent.loadedMetadata(media)
  media.currentTime = 600
  // Stands in for the browser's own controls, which also toggle and seek.
  const native = vi.fn()
  media.addEventListener('keydown', native)
  let paused = true
  Object.defineProperty(media, 'paused', { configurable: true, get: () => paused })
  const play = vi.spyOn(media, 'play').mockImplementation(async () => {
    paused = false
  })
  fireEvent.keyDown(media, { key: ' ' })
  // Holding Space repeats keydown; that must not flip play state back and forth.
  fireEvent.keyDown(media, { key: ' ', repeat: true })
  fireEvent.keyDown(media, { key: ' ', repeat: true })
  expect(play).toHaveBeenCalledOnce()
  expect(fireEvent.keyUp(media, { key: ' ' })).toBe(false)
  fireEvent.keyDown(media, { key: 'ArrowRight' })
  expect(media.currentTime).toBe(601)
  expect(native).not.toHaveBeenCalled()
  // Typing in a field keeps its keys.
  const field = document.body.appendChild(document.createElement('input'))
  fireEvent.keyDown(field, { key: 'ArrowRight' })
  fireEvent.keyDown(field, { key: ' ' })
  expect(media.currentTime).toBe(601)
  expect(play).toHaveBeenCalledOnce()
  field.remove()
})
it('leaves unready media alone and accepts seek shortcuts from the visible seek buttons', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  media.currentTime = 50
  expect(fireEvent.keyDown(media, { key: 'ArrowRight' })).toBe(true)
  expect(media.currentTime).toBe(50)
  Object.defineProperty(media, 'duration', { configurable: true, value: 180 })
  Object.defineProperty(media, 'readyState', { configurable: true, value: 1 })
  fireEvent.loadedMetadata(media)
  const forward = screen.getByRole('button', { name: 'Forward 1 second' })
  fireEvent.keyDown(forward, { key: 'ArrowRight', ctrlKey: true })
  expect(media.currentTime).toBe(80)
  fireEvent.click(forward)
  expect(media.currentTime).toBe(81)
  fireEvent.click(screen.getByRole('button', { name: 'Back 30 seconds' }))
  expect(media.currentTime).toBe(51)
  const play = vi.spyOn(media, 'play').mockResolvedValue()
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  expect(play).toHaveBeenCalledOnce()
  fireEvent.play(media)
  const pause = vi.spyOn(media, 'pause').mockImplementation(() => {})
  Object.defineProperty(media, 'paused', { configurable: true, value: false })
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(pause).toHaveBeenCalled()
})
it('steps playback speed with - and +, leaving them to typing, Ctrl zoom and the scrubber', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  Object.defineProperty(media, 'duration', { configurable: true, value: 180 })
  fireEvent.loadedMetadata(media)
  expect(media.playbackRate).toBe(1)
  expect(fireEvent.keyDown(document.body, { key: '+', shiftKey: true })).toBe(false)
  expect(media.playbackRate).toBe(1.25)
  fireEvent.keyDown(document.body, { key: '=' })
  expect(media.playbackRate).toBe(1.5)
  fireEvent.keyDown(document.body, { key: '-' })
  fireEvent.keyDown(document.body, { key: '-' })
  fireEvent.keyDown(document.body, { key: '-' })
  expect(media.playbackRate).toBe(0.75)
  for (let i = 0; i < 5; i++) fireEvent.keyDown(document.body, { key: '-' })
  expect(media.playbackRate).toBe(0.25)
  for (let i = 0; i < 9; i++) fireEvent.keyDown(document.body, { key: '+' })
  expect(media.playbackRate).toBe(2)
  // Ctrl/Cmd +/- belong to the browser's page zoom.
  expect(fireEvent.keyDown(document.body, { key: '-', ctrlKey: true })).toBe(true)
  expect(fireEvent.keyDown(document.body, { key: '-', metaKey: true })).toBe(true)
  expect(media.playbackRate).toBe(2)
  const input = document.body.appendChild(document.createElement('input'))
  expect(fireEvent.keyDown(input, { key: '-' })).toBe(true)
  const slider = document.body.appendChild(document.createElement('div'))
  slider.setAttribute('role', 'slider')
  expect(fireEvent.keyDown(slider, { key: '-' })).toBe(true)
  expect(media.playbackRate).toBe(2)
  input.remove()
  slider.remove()
})
it('resyncs sound and picture with one seek in place once a speed change settles', async () => {
  await start()
  const media = screen.getByLabelText('Private game') as HTMLVideoElement
  Object.defineProperty(media, 'duration', { configurable: true, value: 180 })
  Object.defineProperty(media, 'readyState', { configurable: true, value: 4 })
  let paused = false
  Object.defineProperty(media, 'paused', { configurable: true, get: () => paused })
  fireEvent.loadedMetadata(media)
  media.currentTime = 42
  const seeks = vi.fn()
  const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')!
  Object.defineProperty(media, 'currentTime', {
    configurable: true,
    get: () => time.get!.call(media),
    set: (value: number) => {
      seeks(value)
      time.set!.call(media, value)
    },
  })
  // A burst of changes resyncs once, after the last.
  fireEvent.keyDown(document.body, { key: '+' })
  fireEvent.rateChange(media)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100)
  })
  fireEvent.keyDown(document.body, { key: '+' })
  fireEvent.rateChange(media)
  expect(seeks).not.toHaveBeenCalled()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
  expect(seeks).toHaveBeenCalledExactlyOnceWith(42)
  // A seek of the viewer's own in between already resyncs.
  seeks.mockClear()
  fireEvent.rateChange(media)
  fireEvent.seeking(media)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
  expect(seeks).not.toHaveBeenCalled()
  // Changed while paused: resync when playback resumes.
  paused = true
  fireEvent.rateChange(media)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400)
  })
  expect(seeks).not.toHaveBeenCalled()
  paused = false
  fireEvent.playing(media)
  expect(seeks).toHaveBeenCalledExactlyOnceWith(42)
  fireEvent.playing(media)
  expect(seeks).toHaveBeenCalledOnce()
})

it('steps 2s on quick repeat arrow presses, 1s for the first or after a pause', () => {
  resetRapidStep()
  expect(rapidStep(1, 0)).toBe(1)
  expect(rapidStep(1, 200)).toBe(2)
  expect(rapidStep(1, 400)).toBe(2)
  expect(rapidStep(-1, 600)).toBe(-1)
  expect(rapidStep(-1, 800)).toBe(-2)
  expect(rapidStep(-1, 2000)).toBe(-1)
  expect(rapidStep(10, 2100)).toBe(10)
})
