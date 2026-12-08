import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../services/githubApi.js', () => ({ fetchGithubFiles: vi.fn(), fetchGithubBlob: vi.fn() }))
import { fetchGithubFiles, fetchGithubBlob } from '../../services/githubApi.js'
import PrChanges from './PrChanges.jsx'

const MAIN = 'https://github.com/org/repo/pull/1'
const SECOND = 'https://github.com/org/lib/pull/2'
const ok = (updatedAt = 't1') => ({ ok: true, pr: { updatedAt } })
const file = (filename, over = {}) => ({ filename, previousFilename: null, status: 'modified', additions: 2, deletions: 1, patch: '@@ -1,2 +1,3 @@\n keep\n-old\n+new\n+more', ...over })

beforeEach(() => {
  fetchGithubFiles.mockReset()
})

describe('PrChanges', () => {
  it('renders nothing until GitHub answered for a linked PR', () => {
    const { container } = render(<PrChanges urls={[MAIN]} ghByUrl={{}} />)
    expect(container).toBeEmptyDOMElement()
    expect(fetchGithubFiles).not.toHaveBeenCalled()
  })

  it('opened card still waiting for GitHub → spinner card (only when connected)', () => {
    const { rerender, container } = render(<PrChanges urls={[MAIN]} ghByUrl={{}} connected />)
    expect(screen.getByText('Loading from GitHub…')).toBeInTheDocument()
    rerender(<PrChanges urls={[MAIN]} ghByUrl={{}} connected={false} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: { ok: false, error: 'repo_not_visible' } }} connected />)
    expect(container).toBeEmptyDOMElement()
  })

  it('small PR: lists files with totals and opens every diff', async () => {
    fetchGithubFiles.mockResolvedValue({ ok: true, files: [file('src/a.js'), file('b.md', { status: 'added', additions: 5, deletions: 0 })] })
    render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok() }} />)
    expect(await screen.findByText('(2 files)')).toBeInTheDocument()
    expect(screen.getByText('+7')).toBeInTheDocument()
    expect(screen.getAllByText('new')).toHaveLength(2) // both diffs open
    expect(screen.getByTitle('Added')).toHaveTextContent('A')
  })

  it('bigger PR: files start collapsed and toggle one by one / all', async () => {
    fetchGithubFiles.mockResolvedValue({ ok: true, files: ['a', 'b', 'c', 'd'].map((n) => file(`${n}.js`)) })
    render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok() }} />)
    await screen.findByText('(4 files)')
    expect(screen.queryByText('new')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /a\.js/ }))
    expect(screen.getAllByText('new')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getAllByText('new')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('new')).toBeNull()
  })

  it('no patch (binary / too large) → link to GitHub instead', async () => {
    fetchGithubFiles.mockResolvedValue({ ok: true, files: [file('logo.png', { patch: null })] })
    render(<PrChanges urls={[MAIN + '/files']} ghByUrl={{ [MAIN + '/files']: ok() }} />)
    expect(await screen.findByRole('link', { name: 'Open on GitHub' })).toHaveAttribute('href', MAIN + '/files')
  })

  it('several PRs: one tab each, switching loads that PR', async () => {
    fetchGithubFiles.mockImplementation(async (u) => ({ ok: true, files: [file(u === MAIN ? 'main.js' : 'lib.js')] }))
    render(<PrChanges urls={[MAIN, SECOND]} ghByUrl={{ [MAIN]: ok(), [SECOND]: ok() }} />)
    expect(await screen.findByText('main.js')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'PR 2 · lib #2' }))
    expect(await screen.findByText('lib.js')).toBeInTheDocument()
    expect(fetchGithubFiles).toHaveBeenLastCalledWith(SECOND)
  })

  it('reloads when the PR changes on GitHub, and explains errors', async () => {
    fetchGithubFiles.mockResolvedValueOnce({ ok: true, files: [file('a.js')] })
    const { rerender } = render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok('t1') }} />)
    await screen.findByText('a.js')
    fetchGithubFiles.mockResolvedValueOnce({ ok: false, error: 'repo_not_visible' })
    rerender(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok('t2') }} />)
    await waitFor(() => expect(fetchGithubFiles).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/install the app on it/)).toBeInTheDocument()
  })
})

describe('PrChanges — Show full file', () => {
  const SHA = 'b'.repeat(40)
  beforeEach(() => {
    fetchGithubFiles.mockReset()
    fetchGithubBlob.mockReset()
  })
  const one = (over) => fetchGithubFiles.mockResolvedValue({ ok: true, files: [file('src/a.js', { sha: SHA, patch: '@@ -2,1 +2,1 @@\n-old\n+new', ...over })] })

  it('loads nothing until pressed, then shows the whole file with the change in place', async () => {
    one()
    fetchGithubBlob.mockResolvedValue({ ok: true, text: 'first\nnew\nlast\n' })
    render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok() }} />)
    await screen.findByText('new')
    expect(screen.queryByText('first')).toBeNull()
    expect(fetchGithubBlob).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Show full file' }))
    expect(await screen.findByText('first')).toBeInTheDocument()
    expect(screen.getByText('last')).toBeInTheDocument()
    expect(screen.getByText('old')).toBeInTheDocument() // deleted line still shown in place
    expect(screen.getByText('Full file · 3 lines')).toBeInTheDocument()
    expect(fetchGithubBlob).toHaveBeenCalledWith(MAIN, SHA)
    fireEvent.click(screen.getByRole('button', { name: 'Show changes only' }))
    expect(screen.queryByText('first')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show full file' }))
    expect(screen.getByText('first')).toBeInTheDocument()
    expect(fetchGithubBlob).toHaveBeenCalledTimes(1) // kept, not refetched
  })

  it('explains a file that is too big', async () => {
    one()
    fetchGithubBlob.mockResolvedValue({ ok: false, error: 'too_large' })
    render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok() }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show full file' }))
    expect(await screen.findByText(/too big to show in full/)).toBeInTheDocument()
  })

  it('no button for added / removed files (their diff already is the whole file)', async () => {
    one({ status: 'added' })
    render(<PrChanges urls={[MAIN]} ghByUrl={{ [MAIN]: ok() }} />)
    await screen.findByText('new')
    expect(screen.queryByRole('button', { name: 'Show full file' })).toBeNull()
  })
})
