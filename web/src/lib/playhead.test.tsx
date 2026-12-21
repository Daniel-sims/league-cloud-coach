import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createPlayhead, usePlayhead } from './playhead'

afterEach(cleanup)

it('re-renders a reader only when what it reads from the playhead changes', () => {
  const playhead = createPlayhead()
  let renders = 0
  function Row() {
    renders++
    const row = usePlayhead(playhead, (ms) => (ms === null ? null : Math.floor(ms / 1000)))
    return <p>{row === null ? 'none' : `row ${row}`}</p>
  }
  render(<Row />)
  expect(screen.getByText('none')).toBeInTheDocument()
  act(() => playhead.set(1000))
  expect(screen.getByText('row 1')).toBeInTheDocument()
  const before = renders
  for (const ms of [1250, 1500, 1750]) act(() => playhead.set(ms))
  expect(renders).toBe(before)
  act(() => playhead.set(2000))
  expect(screen.getByText('row 2')).toBeInTheDocument()
})
