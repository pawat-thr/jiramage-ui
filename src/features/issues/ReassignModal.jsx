import { useEffect, useState } from 'react'
import ModalShell from '../../components/common/ModalShell.jsx'
import Spinner from '../../components/common/Spinner.jsx'
import { searchUsers, assignIssue, fetchIssuePeople, resolveAccountIds } from '../../services/jiraApi.js'
import { CFG } from '../../config/appConfig.js'
import { auth } from '../../services/firebase.js'
import { emptyState } from '../../utils/ui.js'
import { emailUsername } from '../../utils/format.js'
import Avatar from '../../components/common/Avatar.jsx'

// "Me" = the signed-in person in team mode, the token user otherwise.
const myEmail = () => auth?.currentUser?.email || CFG.email || ''

const optionBtn =
  'w-full rounded-xl border border-line bg-field px-3.5 py-2.5 text-left text-sm text-ink-soft hover:border-accent hover:text-accent-bright'

// Suggestion rows share the search-result look: avatar + name + muted detail.
const suggestionBtn =
  'flex w-full items-center gap-3 rounded-xl border border-line bg-field px-3.5 py-2 text-left text-sm text-ink-soft hover:border-accent hover:text-accent-bright disabled:cursor-not-allowed disabled:opacity-50'

export default function ReassignModal({ issue, onClose, onDone, onError }) {
  const [query, setQuery] = useState('')
  const [users, setUsers] = useState(null)
  const [searching, setSearching] = useState(false)
  // Shortcut targets: the row's issue doesn't carry the reporter, so fetch
  // reporter + current assignee fresh (also tells us which shortcuts to hide).
  const [people, setPeople] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let on = true
    fetchIssuePeople(issue.key).then(
      (r) => on && setPeople(r.fields || {}),
      () => on && setPeople({}), // shortcuts degrade, search still works
    )
    return () => {
      on = false
    }
  }, [issue.key])

  const assign = async (accountId, label) => {
    if (busy) return
    setBusy(true)
    try {
      await assignIssue(issue.key, accountId)
      onDone(accountId ? `${issue.key} reassigned to ${label}` : `${issue.key} unassigned`)
    } catch (err) {
      onError(err)
    } finally {
      setBusy(false)
    }
  }

  const assignMe = async () => {
    if (busy) return
    setBusy(true)
    try {
      const me = myEmail()
      const ids = await resolveAccountIds([me])
      if (!ids[me]) throw new Error(`No Jira account found for ${me}`)
      await assignIssue(issue.key, ids[me])
      onDone(`${issue.key} reassigned to me`)
    } catch (err) {
      onError(err)
    } finally {
      setBusy(false)
    }
  }

  const search = async (e) => {
    e.preventDefault()
    if (!query.trim()) return
    setSearching(true)
    try {
      setUsers(await searchUsers(query.trim()))
    } catch (err) {
      onError(err)
    } finally {
      setSearching(false)
    }
  }

  const reporter = people?.reporter
  const assigneeId = people?.assignee?.accountId || null
  const meIsAssignee = (people?.assignee?.emailAddress || '').toLowerCase() === myEmail().toLowerCase()
  const showMe = myEmail() !== '' && !meIsAssignee
  const showReporter = !!(reporter?.accountId && reporter.accountId !== assigneeId)
  const showUnassign = !!assigneeId

  return (
    <ModalShell title={`Reassign ${issue.key}`} subtitle={issue.fields.summary} onClose={onClose}>
      {people !== null && (showMe || showReporter || showUnassign) && (
        <div className="mb-4 grid gap-1.5">
          <div className="text-[11px] font-semibold tracking-wider text-muted uppercase">Suggestions</div>
          {showMe && (
            <button className={suggestionBtn} disabled={busy} onClick={assignMe}>
              <Avatar
                id={myEmail()}
                name={emailUsername(myEmail())}
                className="grid size-7 place-items-center rounded-full text-[10px] font-bold text-bg"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">Assign to me</span>
                <span className="block truncate text-xs text-muted">{myEmail()}</span>
              </span>
            </button>
          )}
          {showReporter && (
            <button
              className={suggestionBtn}
              disabled={busy}
              onClick={() => assign(reporter.accountId, reporter.displayName)}
            >
              <Avatar
                id={reporter.emailAddress || reporter.accountId}
                name={reporter.displayName}
                className="grid size-7 place-items-center rounded-full text-[10px] font-bold text-bg"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{reporter.displayName}</span>
                <span className="block truncate text-xs text-muted">Reporter of this card</span>
              </span>
            </button>
          )}
          {showUnassign && (
            <button className={suggestionBtn} disabled={busy} onClick={() => assign(null)}>
              <span className="grid size-7 shrink-0 place-items-center rounded-full border border-dashed border-line-strong text-sm text-muted">
                –
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">Unassign</span>
                <span className="block truncate text-xs text-muted">Leave the card with no assignee</span>
              </span>
            </button>
          )}
        </div>
      )}
      <form onSubmit={search}>
        <input
          type="text"
          autoFocus
          className="mb-3 w-full rounded-xl border border-line bg-field px-3.5 py-2 text-ink placeholder:text-muted"
          placeholder="Type name or email, press Enter…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>
      {searching && <Spinner label="" className="py-4" />}
      {users && !searching && (
        <div className="grid max-h-[300px] gap-1.5 overflow-y-auto">
          {users.map((u) => (
            <button key={u.accountId} className={optionBtn} onClick={() => assign(u.accountId, u.displayName)}>
              {u.displayName}
              {u.emailAddress && <span className="block text-xs text-muted">{u.emailAddress}</span>}
            </button>
          ))}
          {!users.length && <div className={emptyState}>No users found.</div>}
        </div>
      )}
    </ModalShell>
  )
}
