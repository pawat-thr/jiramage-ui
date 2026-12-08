import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CFG } from '../config/appConfig.js'

vi.mock('../services/firebase.js', () => ({ firebaseEnabled: true, db: {}, auth: {} }))
vi.mock('../components/common/Avatar.jsx', () => ({ default: () => null }))
vi.mock('../services/teamBoardApi.js', () => ({
  watchLabels: (cb) => (cb([{ id: 'l1', name: 'Sprint 5' }]), () => {}),
  watchTasks: (cb) => (cb([{ id: 't1', refOn: true, refKey: 'DX-3', refSummary: 'Old one', label: 'Sprint 5', status: 'todo', env: '1', users: [] }]), () => {}),
  createLabel: vi.fn(),
  renameLabel: vi.fn(),
  deleteLabel: vi.fn(),
  createTask: vi.fn(),
  createTasks: vi.fn().mockResolvedValue(1),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
}))
vi.mock('../services/jiraApi.js', () => ({
  fetchStories: vi.fn(),
  fetchSubtasksForParents: vi.fn(),
  fetchPageSpaces: vi.fn(),
  searchStoriesByText: vi.fn(),
}))
vi.mock('../features/issues/useSpecLinks.js', () => ({ linksForParents: vi.fn() }))
import { fetchStories, fetchSubtasksForParents } from '../services/jiraApi.js'
import { createTasks } from '../services/teamBoardApi.js'
import TeamBoardPage from './TeamBoardPage.jsx'

const REL = 'customfield_rel'
const orig = { releaseField: CFG.releaseField, subtaskPrefixBe: CFG.subtaskPrefixBe }
beforeEach(() => {
  Object.assign(CFG, { releaseField: REL, subtaskPrefixBe: '[BE]' })
  const st = (key, summary) => ({ key, fields: { summary, status: { name: 'To Do' }, [REL]: [{ value: 'R1' }] } })
  fetchStories.mockResolvedValue([st('DX-1', 'Refund API'), st('DX-3', 'Old one')])
  fetchSubtasksForParents.mockResolvedValue([
    { fields: { summary: '[BE] a', parent: { key: 'DX-1' } } },
    { fields: { summary: '[BE] b', parent: { key: 'DX-3' } } },
  ])
})
afterEach(() => Object.assign(CFG, orig))

it('Team Board → Sync from Jira adds the missing stories with the syncing user as owner', async () => {
  const onNotify = vi.fn()
  render(
    <MemoryRouter initialEntries={['/team-board']}>
      <TeamBoardPage user={{ email: 'pawat.t@x.com', name: 'Pawat' }} onNotify={onNotify} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Sync from Jira/ }))
  const rel = await screen.findByLabelText('Release')
  await waitFor(() => expect(rel).not.toBeDisabled())
  fireEvent.change(rel, { target: { value: 'R1' } })
  await screen.findByText('1 to add') // DX-3 is already on the board
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to board' }))
  await waitFor(() => expect(createTasks).toHaveBeenCalledTimes(1))
  expect(createTasks.mock.calls[0][0]).toEqual([
    expect.objectContaining({ refKey: 'DX-1', refSummary: 'Refund API', authorEmail: 'pawat.t@x.com', authorName: 'Pawat' }),
  ])
  expect(onNotify).toHaveBeenCalledWith("✓ Added 1 card from Jira — you're the owner")
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull()) // popup closed
})
