import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const MAIN = 'https://github.com/org/repo/pull/1'
const OLD = 'https://github.com/org/repo/pull/99'
const BOARD = [
  { id: 'p1', title: 'Refund API', status: 'approved', authorEmail: 'owner@x.co', reviewers: ['me@x.co'], mainUrl: MAIN, extraPrs: [] },
  { id: 'p9', title: 'Old merged work', status: 'merged', authorEmail: 'owner@x.co', reviewers: ['me@x.co'], mainUrl: OLD, extraPrs: [] },
]
const asked = [] // every url set the page handed to useGithub
const api = { markMergedFromGithub: vi.fn(), sendNotifications: vi.fn() }
let ghByUrl = {}

vi.mock('../services/firebase.js', () => ({ firebaseEnabled: true }))
vi.mock('../services/prApi.js', () => ({
  watchPRs: (cb) => {
    cb(BOARD)
    return () => {}
  },
  createPR: vi.fn(),
  updatePR: vi.fn(),
  deletePR: vi.fn(),
  markMergedFromGithub: (...a) => api.markMergedFromGithub(...a),
  watchComments: () => () => {},
  addComment: vi.fn(),
  setStatus: vi.fn(),
}))
vi.mock('../components/common/Avatar.jsx', () => ({ default: () => null }))
vi.mock('../services/notificationsApi.js', () => ({ sendNotifications: (...a) => api.sendNotifications(...a) }))
vi.mock('../features/pr/useGithub.js', () => ({
  useGithub: (urls) => {
    asked.push(urls)
    return { gh: { configured: true, connected: true, login: 'me' }, connected: true, byUrl: ghByUrl, disconnect: vi.fn() }
  },
}))

const { default: PrBoardPage } = await import('./PrBoardPage.jsx')
const renderBoard = (user = { email: 'me@x.co', name: 'Me' }, path = '/pr-review') => {
  const onNotify = vi.fn()
  render(
    <MemoryRouter initialEntries={[path]}>
      <PrBoardPage user={user} onNotify={onNotify} />
    </MemoryRouter>,
  )
  return onNotify
}

beforeEach(() => {
  vi.clearAllMocks()
  asked.length = 0
  api.sendNotifications.mockResolvedValue()
})

describe('PrBoardPage — GitHub merged → Merged', () => {
  it('a reviewer’s board marks it Merged once and tells the owner', async () => {
    ghByUrl = { [MAIN]: { ok: true, pr: { state: 'merged', additions: 1, deletions: 0, changedFiles: 1, requested: [], approvedBy: [], changesBy: [] } } }
    api.markMergedFromGithub.mockResolvedValue(true)
    const onNotify = renderBoard()
    await waitFor(() => expect(api.markMergedFromGithub).toHaveBeenCalledWith('p1'))
    expect(api.markMergedFromGithub).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith(expect.stringMatching(/merged on GitHub — marked as Merged/)))
    expect(api.sendNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'pr_status_changed', toEmails: ['owner@x.co'], refId: 'p1', extra: { statusLabel: 'Merged', via: 'github' } }),
    )
  })

  it('no toast / inbox when another board already flipped it', async () => {
    api.markMergedFromGithub.mockResolvedValue(false)
    const onNotify = renderBoard()
    await waitFor(() => expect(api.markMergedFromGithub).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(onNotify).not.toHaveBeenCalled()
    expect(api.sendNotifications).not.toHaveBeenCalled()
  })

  it('people who may not change status never write', async () => {
    renderBoard({ email: 'someone@x.co', name: 'S' })
    await screen.findByText('Refund API')
    expect(api.markMergedFromGithub).not.toHaveBeenCalled()
  })

  it('still open on GitHub → nothing happens', async () => {
    ghByUrl = { [MAIN]: { ok: true, pr: { state: 'open', additions: 1, deletions: 0, changedFiles: 1, requested: [], approvedBy: [], changesBy: [], review: 'none' } } }
    renderBoard()
    await screen.findByText('Refund API')
    expect(api.markMergedFromGithub).not.toHaveBeenCalled()
  })
})

describe('PrBoardPage — what gets loaded from GitHub', () => {
  it('the board only loads cards that are not Merged yet', async () => {
    ghByUrl = {}
    renderBoard()
    await screen.findByText('Old merged work')
    expect(asked.at(-1)).toEqual([MAIN])
  })

  it('opening a Merged card adds its link, and shows a spinner until the data lands', async () => {
    ghByUrl = {}
    renderBoard(undefined, '/pr-review/p9')
    await screen.findByText('Old merged work')
    expect(asked.at(-1)).toEqual([MAIN, OLD])
    expect(screen.getAllByText('Loading from GitHub…').length).toBeGreaterThan(0)
  })
})
