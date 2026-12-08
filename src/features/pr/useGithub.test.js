import { renderHook, waitFor, act } from '@testing-library/react'

vi.mock('../../services/githubApi.js', () => ({
  githubStatus: vi.fn(async () => ({ configured: true, connected: true, login: 'me' })),
  githubDisconnect: vi.fn(async () => {}),
  fetchGithubPrs: vi.fn(),
}))
import { fetchGithubPrs } from '../../services/githubApi.js'
import { useGithub } from './useGithub.js'

const A = 'https://github.com/o/r/pull/1'
const B = 'https://github.com/o/r/pull/2'
const okFor = (urls) => Object.fromEntries(urls.map((u) => [u, { ok: true, pr: { state: 'open' } }]))

beforeEach(() => {
  fetchGithubPrs.mockReset()
})

describe('useGithub', () => {
  it('a growing link set fetches only the NEW links', async () => {
    fetchGithubPrs.mockImplementation(async (urls) => okFor(urls))
    const { result, rerender } = renderHook(({ urls }) => useGithub(urls), { initialProps: { urls: [A] } })
    await waitFor(() => expect(result.current.byUrl[A]).toBeTruthy())
    expect(fetchGithubPrs).toHaveBeenLastCalledWith([A])
    rerender({ urls: [A, B] }) // e.g. a Merged card was opened
    await waitFor(() => expect(result.current.byUrl[B]).toBeTruthy())
    expect(fetchGithubPrs).toHaveBeenLastCalledWith([B])
    expect(fetchGithubPrs).toHaveBeenCalledTimes(2)
    // going back (set shrinks) keeps the data and fetches nothing
    rerender({ urls: [A] })
    expect(result.current.byUrl[B]).toBeTruthy()
    expect(fetchGithubPrs).toHaveBeenCalledTimes(2)
  })

  it('a failed load never leaves a card spinning', async () => {
    fetchGithubPrs.mockRejectedValue(new Error('GitHub HTTP 502'))
    const { result } = renderHook(() => useGithub([A]))
    await waitFor(() => expect(result.current.byUrl[A]).toEqual({ ok: false, error: 'load_failed' }))
    expect(result.current.error).toBe('GitHub HTTP 502')
  })

  it('disconnect clears the data', async () => {
    fetchGithubPrs.mockImplementation(async (urls) => okFor(urls))
    const { result } = renderHook(() => useGithub([A]))
    await waitFor(() => expect(result.current.byUrl[A]).toBeTruthy())
    await act(() => result.current.disconnect())
    expect(result.current.byUrl).toEqual({})
  })
})
