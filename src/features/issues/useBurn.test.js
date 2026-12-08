import { renderHook } from '@testing-library/react'

vi.mock('../../services/jiraApi.js', () => ({ fetchChangelog: vi.fn() }))
import { useBurn } from './useBurn.js'

describe('useBurn', () => {
  it('settles when the caller passes a fresh empty list every render (no render loop)', () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useBurn([]) // new [] each render, like `teamIssues || []`
    })
    expect(result.current).toEqual({})
    expect(renders).toBeLessThan(5)
  })

  it('accepts null while data is loading', () => {
    const { result } = renderHook(() => useBurn(null))
    expect(result.current).toEqual({})
  })
})
