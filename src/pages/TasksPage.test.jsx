import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'

// The table + network hooks are tested elsewhere — stub them so this test
// locks only the page's own job: which dataset/filters/columns it shows.
vi.mock('../features/issues/IssueTable.jsx', () => ({
  default: ({ issues, showAssignee }) => (
    <div data-testid="table" data-assignee={String(showAssignee)}>
      {issues.map((i) => (
        <span key={i.key}>{i.key}</span>
      ))}
    </div>
  ),
}))
vi.mock('../features/issues/useSpecLinks.js', () => ({ useSpecLinks: () => ({}) }))
vi.mock('../features/issues/useBurn.js', () => ({ useBurn: () => ({}) }))

const { default: TasksPage } = await import('./TasksPage.jsx')

const issue = (key, who, status = 'In Dev', cat = 'indeterminate') => ({
  key,
  fields: {
    summary: `Summary ${key}`,
    status: { name: status, statusCategory: { key: cat } },
    issuetype: { name: 'Sub-task', hierarchyLevel: -1 },
    assignee: { displayName: who, emailAddress: `${who}@x.co` },
  },
})
const MINE = [issue('DX-1', 'bank'), issue('DX-9', 'bank')]
const TEAM = [issue('DX-1', 'bank'), issue('DX-2', 'golf'), issue('DX-3', 'ohm')]

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

const renderPage = (url = '/tasks', props = {}) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <TasksPage
        myIssues={MINE}
        teamIssues={TEAM}
        hideDone
        nameFilter=""
        onNameFilter={() => {}}
        onToggleHide={() => {}}
        onRefresh={() => {}}
        refreshing={false}
        onTransition={() => {}}
        onReassign={() => {}}
        {...props}
      />
      <Where />
    </MemoryRouter>,
  )

const keys = () => [...screen.getByTestId('table').querySelectorAll('span')].map((s) => s.textContent)

describe('TasksPage — My Tasks + Team Task merged', () => {
  it('defaults to the whole team, with the Member filter and assignee column', () => {
    renderPage()
    expect(keys()).toEqual(['DX-1', 'DX-2', 'DX-3'])
    expect(screen.getByRole('button', { name: /My tasks only/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: /Member/ })).toBeInTheDocument()
    expect(screen.getByTestId('table').dataset.assignee).toBe('true')
  })

  it('"My tasks only" switches to MY dataset, hides Member + assignee, and writes ?mine=1', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /My tasks only/ }))
    expect(keys()).toEqual(['DX-1', 'DX-9']) // DX-9 exists only in myIssues
    expect(screen.queryByRole('button', { name: /Member/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('table').dataset.assignee).toBe('false')
    expect(screen.getByTestId('where').textContent).toBe('/tasks?mine=1')
    // and back to the team
    await userEvent.click(screen.getByRole('button', { name: /My tasks only/ }))
    expect(keys()).toEqual(['DX-1', 'DX-2', 'DX-3'])
    expect(screen.getByTestId('where').textContent).toBe('/tasks')
  })

  it('opens in "mine" mode from the URL (old /my-tasks redirect target)', () => {
    renderPage('/tasks?mine=1')
    expect(keys()).toEqual(['DX-1', 'DX-9'])
    expect(screen.getByRole('button', { name: /My tasks only/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('a dashboard member drill-through filter applies to the team view only', () => {
    renderPage('/tasks', { nameFilter: 'golf' })
    expect(keys()).toEqual(['DX-2'])
  })

  it('the member filter is ignored in "mine" mode (never an empty mine list)', () => {
    renderPage('/tasks?mine=1', { nameFilter: 'golf' })
    expect(keys()).toEqual(['DX-1', 'DX-9'])
  })

  it('shows a spinner while the active dataset is still loading', () => {
    renderPage('/tasks', { teamIssues: null })
    expect(screen.queryByTestId('table')).not.toBeInTheDocument()
  })
})
