import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GhStrip, GithubConnect } from './GithubPr.jsx'
import { normalizePr } from './github.js'

vi.mock('../../services/githubApi.js', () => ({
  githubConnectUrl: (p) => `/github/login?return=${encodeURIComponent(p)}`,
  fetchGithubPrs: vi.fn(),
}))
import { fetchGithubPrs } from '../../services/githubApi.js'
import PrForm from './PrForm.jsx'

const pr = (over = {}) => ({
  ok: true,
  pr: {
    ...normalizePr({ title: 'Fix', state: 'OPEN', additions: 120, deletions: 30, changedFiles: 6, headRefName: 'feat/x', baseRefName: 'main', author: { login: 'bank' } }),
    ...over,
  },
})

describe('GhStrip', () => {
  it('renders nothing before data arrives or for non-GitHub links', () => {
    const { container, rerender } = render(<GhStrip result={undefined} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<GhStrip result={{ ok: false, error: 'not_github' }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows state, checks, review and size', () => {
    render(<GhStrip result={pr({ ci: 'failing', review: 'approved', approvedBy: ['peradone'] })} />)
    expect(screen.getByText('Open')).toBeInTheDocument()
    expect(screen.getByText('Checks failing')).toBeInTheDocument()
    expect(screen.getByText('Approved by peradone')).toBeInTheDocument()
    expect(screen.getByText('+120')).toBeInTheDocument()
    expect(screen.getByText(/6 files/)).toBeInTheDocument()
  })

  it('hides review state once merged; detail adds branch + author', () => {
    render(<GhStrip detail result={pr({ state: 'merged', review: 'changes_requested', changesBy: ['x'] })} />)
    expect(screen.getByText('Merged')).toBeInTheDocument()
    expect(screen.queryByText(/Changes requested/)).toBeNull()
    expect(screen.getByText('feat/x → main')).toBeInTheDocument()
    expect(screen.getByText('opened by @bank')).toBeInTheDocument()
  })

  it('loading: a spinner while the opened card waits for GitHub', () => {
    render(<GhStrip result={undefined} loading />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading from GitHub…')
  })

  it('explains failures in words', () => {
    render(<GhStrip result={{ ok: false, error: 'repo_not_allowed' }} />)
    expect(screen.getByText('Repo not in GITHUB_REPOS')).toBeInTheDocument()
  })
})

describe('GithubConnect', () => {
  const at = (ui) => render(<MemoryRouter initialEntries={['/pr-review/abc']}>{ui}</MemoryRouter>)

  it('is hidden when the server has no GitHub app', () => {
    const { container } = at(<GithubConnect gh={{ configured: false }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('links to the sign-in and comes back to the current page', () => {
    at(<GithubConnect gh={{ configured: true, connected: false }} />)
    expect(screen.getByRole('link', { name: /Connect GitHub/ })).toHaveAttribute('href', '/github/login?return=%2Fpr-review%2Fabc')
  })

  it('surfaces a setup problem instead of a broken sign-in', () => {
    const onError = vi.fn()
    at(<GithubConnect gh={{ configured: true, configError: 'use the Client ID' }} onError={onError} />)
    fireEvent.click(screen.getByRole('button', { name: /GitHub setup needed/ }))
    expect(onError).toHaveBeenCalledWith('use the Client ID')
  })

  it('connected: shows @login and disconnects from its menu', async () => {
    const onDisconnect = vi.fn().mockResolvedValue()
    at(<GithubConnect gh={{ configured: true, connected: true, login: 'bank', repos: ['o/r'] }} onDisconnect={onDisconnect} />)
    fireEvent.click(screen.getByRole('button', { name: /@bank/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect GitHub' }))
    await waitFor(() => expect(onDisconnect).toHaveBeenCalled())
  })
})

describe('PrForm GitHub auto-fill', () => {
  beforeEach(() => {
  fetchGithubPrs.mockReset()
})
  const URL_ = 'https://github.com/org/repo/pull/12'
  const typeUrl = async (value) => {
    fireEvent.change(screen.getByPlaceholderText('https://github.com/org/repo/pull/123'), { target: { value } })
    await act(() => new Promise((r) => setTimeout(r, 450))) // debounce
  }

  it('fills an empty Name with the real PR title', async () => {
    fetchGithubPrs.mockResolvedValue({ [URL_]: pr({ title: 'Add refund API' }) })
    render(<PrForm githubConnected onClose={() => {}} onSubmit={() => {}} />)
    await typeUrl(URL_)
    await waitFor(() => expect(screen.getByPlaceholderText('e.g. Fix checkout race condition')).toHaveValue('Add refund API'))
    expect(screen.getByRole('status')).toHaveTextContent('Found on GitHub: Add refund API')
  })

  it('never overwrites a Name the user typed', async () => {
    fetchGithubPrs.mockResolvedValue({ [URL_]: pr({ title: 'Add refund API' }) })
    render(<PrForm githubConnected onClose={() => {}} onSubmit={() => {}} />)
    fireEvent.change(screen.getByPlaceholderText('e.g. Fix checkout race condition'), { target: { value: 'My name' } })
    await typeUrl(URL_)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Found on GitHub'))
    expect(screen.getByPlaceholderText('e.g. Fix checkout race condition')).toHaveValue('My name')
  })

  it('does not call GitHub when not connected', async () => {
    render(<PrForm onClose={() => {}} onSubmit={() => {}} />)
    await typeUrl(URL_)
    expect(fetchGithubPrs).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
