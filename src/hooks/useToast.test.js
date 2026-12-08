import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useToast, useToastState } from './useToast.js'

describe('useToast', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const setup = () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useToast()
    })
    const state = renderHook(() => useToastState()).result
    return { api: result, state, renders: () => renders }
  }

  it('shows a toast and auto-dismisses after 4 seconds', () => {
    const { api, state } = setup()
    act(() => api.current.showToast('saved'))
    expect(state.current).toEqual({ text: 'saved', error: false })
    act(() => vi.advanceTimersByTime(4000))
    expect(state.current).toBeNull()
  })

  it('showError marks the toast as an error and stringifies Error objects', () => {
    const { api, state } = setup()
    act(() => api.current.showError(new Error('boom')))
    expect(state.current).toEqual({ text: 'boom', error: true })
    act(() => vi.advanceTimersByTime(4000))
  })

  it('a new toast resets the dismiss timer', () => {
    const { api, state } = setup()
    act(() => api.current.showToast('first'))
    act(() => vi.advanceTimersByTime(3000))
    act(() => api.current.showToast('second'))
    act(() => vi.advanceTimersByTime(3000))
    expect(state.current?.text).toBe('second')
    act(() => vi.advanceTimersByTime(1000))
    expect(state.current).toBeNull()
  })

  it('showing a toast does NOT re-render the component that called it', () => {
    const { api, renders } = setup()
    const before = renders()
    act(() => api.current.showToast('x'))
    act(() => vi.advanceTimersByTime(4000))
    expect(renders()).toBe(before)
  })
})
