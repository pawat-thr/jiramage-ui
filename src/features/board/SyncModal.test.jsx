import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { CFG } from '../../config/appConfig.js'

vi.mock('../../services/jiraApi.js', () => ({
  fetchStories: vi.fn(),
  fetchSubtasksForParents: vi.fn(),
  fetchPageSpaces: vi.fn(),
}))
vi.mock('../issues/useSpecLinks.js', () => ({ linksForParents: vi.fn() }))
import { fetchStories, fetchSubtasksForParents, fetchPageSpaces } from '../../services/jiraApi.js'
import { linksForParents } from '../issues/useSpecLinks.js'
vi.mock('../../components/common/Avatar.jsx', () => ({ default: () => null }))
import SyncModal from './SyncModal.jsx'

// the release picker is disabled until the story list has loaded
const releaseSelect = async () => {
  const el = await screen.findByLabelText('Release')
  await waitFor(() => expect(el).not.toBeDisabled())
  return el
}

const REL = 'customfield_rel'
const orig = { releaseField: CFG.releaseField, subtaskPrefixBe: CFG.subtaskPrefixBe, specSpace: CFG.specSpace }
const story = (key, release, summary) => ({
  key,
  fields: { summary, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, [REL]: [{ value: release }] },
})
const USER = { email: 'pawat.t@x.com', name: 'Pawat' }

beforeEach(() => {
  Object.assign(CFG, { releaseField: REL, subtaskPrefixBe: '[BE]', specSpace: 'Merchant' })
  vi.clearAllMocks()
  fetchStories.mockResolvedValue([
    story('DX-1', 'R6.1', 'Refund API'),
    story('DX-2', 'R6.1', 'Cart page'),
    story('DX-3', 'R6.1', 'Old one'),
    story('DX-9', 'R5', 'Other release'),
  ])
  fetchSubtasksForParents.mockResolvedValue([
    { fields: { summary: '[BE] refund', parent: { key: 'DX-1' } } },
    { fields: { summary: '[FE] cart', parent: { key: 'DX-2' } } },
    { fields: { summary: '[BE] old', parent: { key: 'DX-3' } } },
  ])
})
afterEach(() => Object.assign(CFG, orig))

const open = (props = {}) =>
  render(
    <SyncModal
      user={USER}
      tasks={[{ refOn: true, refKey: 'DX-3' }]}
      labels={[{ id: 'l1', name: 'Sprint 5' }]}
      onClose={() => {}}
      onSync={vi.fn().mockResolvedValue()}
      {...props}
    />,
  )

describe('SyncModal', () => {
  it('loads the release list, then shows only matching stories not on the board', async () => {
    open()
    const select = await releaseSelect()
    expect([...select.options].map((o) => o.value)).toEqual(['', 'R5', 'R6.1'])
    fireEvent.change(select, { target: { value: 'R6.1' } })
    await screen.findByText('1 to add')
    expect(screen.getByText(/1 already on the board · 1 don't match/)).toBeInTheDocument()
    expect(screen.getByText('DX-1')).toBeInTheDocument()
    expect(screen.queryByText('DX-2')).toBeNull() // FE only
    expect(screen.queryByText('DX-3')).toBeNull() // already on the board
  })

  it('adds the picked stories with you as owner, label + env applied', async () => {
    const onSync = vi.fn().mockResolvedValue()
    open({ onSync })
    fireEvent.change(await releaseSelect(), { target: { value: 'R6.1' } })
    await screen.findByText('1 to add')
    fireEvent.change(screen.getByLabelText(/^Label/), { target: { value: 'Sprint 5' } })
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to board' }))
    await waitFor(() => expect(onSync).toHaveBeenCalledTimes(1))
    expect(onSync.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        refOn: true, refKey: 'DX-1', refSummary: 'Refund API', authorEmail: USER.email,
        label: 'Sprint 5', env: '2', users: [], syncedRelease: 'R6.1',
      }),
    ])
  })

  it('unticking a story leaves it out; nothing picked = button disabled', async () => {
    open()
    fireEvent.change(await releaseSelect(), { target: { value: 'R6.1' } })
    await screen.findByText('1 to add')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Add DX-1' }))
    expect(screen.getByRole('checkbox', { name: 'Select all' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Add to board' })).toBeDisabled()
  })

  it('spec-space mode uses the Confluence links instead of subtasks', async () => {
    linksForParents.mockResolvedValue({ 'DX-2': [{ url: 'https://x/wiki/spaces/M/pages/7/Spec' }] })
    fetchPageSpaces.mockResolvedValue({ 7: 'Merchant' })
    open()
    fireEvent.change(await releaseSelect(), { target: { value: 'R6.1' } })
    await screen.findByText('1 to add')
    fireEvent.click(screen.getByRole('button', { name: /Spec space/ }))
    await waitFor(() => expect(screen.getByText('DX-2')).toBeInTheDocument())
    expect(screen.queryByText('DX-1')).toBeNull()
  })

  it('BE mode is disabled when SUBTASK_PREFIX_BE is not set (spec mode preselected)', async () => {
    CFG.subtaskPrefixBe = ''
    open()
    await releaseSelect()
    expect(screen.getByRole('button', { name: /BE subtasks/ })).toBeDisabled()
    expect(screen.getByText(/BE subtasks needs SUBTASK_PREFIX_BE/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Spec space/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('select-all checkbox toggles every story', async () => {
    fetchSubtasksForParents.mockResolvedValue([
      { fields: { summary: '[BE] a', parent: { key: 'DX-1' } } },
      { fields: { summary: '[BE] b', parent: { key: 'DX-2' } } },
    ])
    open()
    fireEvent.change(await releaseSelect(), { target: { value: 'R6.1' } })
    await screen.findByText('2 to add')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select none' }))
    expect(screen.getByRole('button', { name: 'Add to board' })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(screen.getByRole('button', { name: 'Add 2 to board' })).toBeEnabled()
  })

  it('a failed Jira load says so instead of spinning', async () => {
    fetchStories.mockRejectedValue(new Error('HTTP 500: boom'))
    open()
    await screen.findByText(/Couldn't load releases: HTTP 500: boom/)
  })
})
