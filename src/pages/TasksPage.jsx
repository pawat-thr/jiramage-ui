import { useDeferredValue, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import FilterMenu from '../components/common/FilterMenu.jsx'
import RefreshButton from '../components/common/RefreshButton.jsx'
import Spinner from '../components/common/Spinner.jsx'
import IssueTable from '../features/issues/IssueTable.jsx'
import { useSpecLinks } from '../features/issues/useSpecLinks.js'
import { useBurn } from '../features/issues/useBurn.js'
import { filterIssues, uniqueSorted, assigneeName, typeName } from '../utils/format.js'
import { cx, chip, chipOn, searchInput, toolbar } from '../utils/ui.js'

// Tasks = the former My Tasks + Team Task pages in one (0.1.9-beta.2).
// Default view = the whole team; the "My tasks only" chip switches to YOUR
// issues. The toggle lives in the URL (?mine=1) so it survives reloads,
// back/forward and bookmarks — and the old /my-tasks address redirects here.
//
// "Mine" keeps the old My Tasks dataset (assignee = currentUser(), no
// team-from date cut), so nothing a user used to see there goes missing.
export default function TasksPage({
  myIssues,
  teamIssues,
  hideDone,
  nameFilter,
  onNameFilter,
  onToggleHide,
  onRefresh,
  refreshing,
  onTransition,
  onReassign,
  burnStatuses,
  burnFinishedStatuses,
}) {
  const [params, setParams] = useSearchParams()
  const mine = params.get('mine') === '1'
  const setMine = (on) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (on) next.set('mine', '1')
        else next.delete('mine')
        return next
      },
      { replace: true },
    )

  const [status, setStatus] = useState('')
  const [type, setType] = useState('')
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search) // typing stays smooth; the table catches up

  const issues = mine ? myIssues : teamIssues
  // the Member filter only means something on the team view
  const name = mine ? '' : nameFilter

  const visible = useMemo(
    () => filterIssues(issues, { hideDone, status, name, search: query, type }),
    [issues, hideDone, status, name, query, type],
  )
  const statusOptions = useMemo(
    () => uniqueSorted((issues || []).map((i) => i.fields.status.name)),
    [issues],
  )
  const nameOptions = useMemo(() => uniqueSorted((teamIssues || []).map(assigneeName)), [teamIssues])
  const typeOptions = useMemo(() => uniqueSorted((issues || []).map(typeName)), [issues])
  const specLinks = useSpecLinks(visible)
  const burn = useBurn(visible, {
    finished: true,
    ...(burnStatuses ? { statuses: burnStatuses } : {}),
    ...(burnFinishedStatuses ? { finishedStatuses: burnFinishedStatuses } : {}),
  })

  return (
    <>
      <div className={toolbar}>
        <input
          type="search"
          className={searchInput}
          placeholder="Search by key or title…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          className={cx(chip, mine && chipOn)}
          aria-pressed={mine}
          onClick={() => setMine(!mine)}
          title={mine ? 'Showing only issues assigned to you — click for the whole team' : 'Show only issues assigned to you'}
        >
          My tasks only
        </button>
        {!mine && <FilterMenu label="Member" value={nameFilter} options={nameOptions} onPick={onNameFilter} />}
        <FilterMenu label="Type" value={type} options={typeOptions} onPick={setType} />
        <FilterMenu label="Status" value={status} options={statusOptions} onPick={setStatus} />
        <button className={cx(chip, hideDone && chipOn)} onClick={onToggleHide}>
          {hideDone ? 'Active only' : 'Showing all'}
        </button>
        <RefreshButton refreshing={refreshing} onClick={onRefresh} />
        <span className="flex-1" />
        <span className="text-[13px] text-muted">
          {visible.length} issue{visible.length === 1 ? '' : 's'}
        </span>
      </div>
      {issues === null ? (
        <Spinner />
      ) : (
        <IssueTable
          issues={visible}
          showAssignee={!mine}
          specLinks={specLinks}
          burn={burn}
          onTransition={onTransition}
          onReassign={onReassign}
        />
      )}
    </>
  )
}
