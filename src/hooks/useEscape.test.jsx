import { render, fireEvent } from '@testing-library/react'
import { useEscape } from './useEscape.js'

function Layer({ onClose, enabled = true, children }) {
  useEscape(onClose, enabled)
  return <div>{children}</div>
}

describe('useEscape', () => {
  it('closes only the top-most layer', () => {
    const outer = vi.fn()
    const inner = vi.fn()
    render(
      <Layer onClose={outer}>
        <Layer onClose={inner} />
      </Layer>,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })

  it('falls back to the layer below once the top one is gone or disabled', () => {
    const outer = vi.fn()
    const { rerender } = render(
      <Layer onClose={outer}>
        <Layer onClose={() => {}} enabled />
      </Layer>,
    )
    rerender(
      <Layer onClose={outer}>
        <Layer onClose={() => {}} enabled={false} />
      </Layer>,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
  })

  it('ignores an Esc a field already handled (preventDefault)', () => {
    const close = vi.fn()
    render(
      <Layer onClose={close}>
        <input onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} data-testid="f" />
      </Layer>,
    )
    const f = document.querySelector('[data-testid=f]')
    fireEvent.keyDown(f, { key: 'Escape' })
    expect(close).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('uses the latest handler without re-binding', () => {
    const a = vi.fn()
    const b = vi.fn()
    const { rerender } = render(<Layer onClose={a} />)
    rerender(<Layer onClose={b} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
  })
})
