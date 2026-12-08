import { useEffect, useMemo, useRef, useState } from 'react'
import ModalShell from '../../components/common/ModalShell.jsx'
import StatusBadge from '../../components/common/StatusBadge.jsx'
import Avatar from '../../components/common/Avatar.jsx'
import { ENVS } from './boardConstants.jsx'
import { loadSyncStories, releaseOptions, storiesInRelease, findCandidates, modeValue, taskFromStory } from './jiraSync.js'
import { emailUsername } from '../../utils/format.js'
import { cx, chip } from '../../utils/ui.js'

const fieldLabel = 'mb-1.5 block text-[11px] font-semibold tracking-[0.08em] text-muted uppercase'
const selectCls =
  'w-full appearance-none rounded-xl border border-line bg-field py-2 pr-9 pl-3.5 text-sm text-ink transition-colors hover:border-line-strong focus:border-accent disabled:opacity-60'
const primaryBtn =
  'rounded-full border border-accent bg-accent-soft px-5 py-2 text-sm font-semibold text-accent-bright transition-colors hover:bg-accent hover:text-bg disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-accent-soft disabled:hover:text-accent-bright'

function Chevron() {
  return (
    <svg viewBox="0 0 16 16" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Rounded segmented control: one choice of a few.
function Segmented({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-full rounded-xl border border-line bg-field p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={o.disabled}
          title={o.title}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 rounded-lg px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40',
            value === o.value ? 'bg-panel text-ink shadow-card ring-1 ring-line' : 'text-muted hover:text-ink-soft',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Checkbox({ checked, indeterminate = false, onChange, label }) {
  const ref = useRef(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      className="size-4 shrink-0 cursor-pointer accent-[var(--color-accent)]"
      checked={checked}
      onChange={onChange}
    />
  )
}

// Loading state: an accent bar sweeping under the panel header, a spinner with
// what is happening right now, then shimmering placeholder rows.
function LoadingPanel({ title, detail }) {
  return (
    <div role="status" aria-live="polite">
      <div className="relative h-[3px] overflow-hidden bg-accent-soft" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 w-2/5 animate-indeterminate rounded-full bg-accent" />
      </div>
      <div className="flex items-center gap-3 px-4 pt-4 pb-2">
        <span className="size-5 shrink-0 animate-spin rounded-full border-[2.5px] border-accent-soft border-t-accent" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-ink">{title}</span>
          {detail && <span className="block text-xs text-muted">{detail}</span>}
        </span>
      </div>
      <div className="divide-y divide-line" aria-hidden="true">
        {[72, 58, 80, 46].map((w, i) => (
          <div key={w} className="flex items-center gap-3 px-4 py-3" style={{ opacity: 1 - i * 0.18 }}>
            <span className="size-4 shrink-0 rounded bg-[color-mix(in_srgb,var(--c-ink)_14%,transparent)]" />
            <span className={cx(shimmer, 'w-16')} />
            <span className={shimmer} style={{ width: `${w / 2}%` }} />
          </div>
        ))}
      </div>
    </div>
  )
}
const shimmer =
  'h-3 animate-shimmer rounded-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--c-ink)_15%,transparent)_25%,color-mix(in_srgb,var(--c-ink)_32%,transparent)_50%,color-mix(in_srgb,var(--c-ink)_15%,transparent)_75%)] bg-[length:200%_100%]'

const PanelNote = ({ children, tone = 'muted' }) => (
  <p className={cx('px-6 py-10 text-center text-[13px]', tone === 'danger' ? 'text-danger' : 'text-muted')}>{children}</p>
)

// "Sync from Jira": pick a release + how to recognise the team's stories →
// the stories not on the board yet → add the ticked ones as board tasks
// (owner = you; label/env optional now, everything editable later).
export default function SyncModal({ user, tasks, labels, onClose, onSync }) {
  const [stories, setStories] = useState(null) // null = loading
  const [loadError, setLoadError] = useState(null)
  const [release, setRelease] = useState('')
  const prefix = modeValue('prefix')
  const space = modeValue('spec')
  const [mode, setMode] = useState(prefix ? 'prefix' : 'spec')
  const [result, setResult] = useState(null) // { add, onBoard, other, total }
  const [progress, setProgress] = useState('')
  const [findError, setFindError] = useState(null)
  const [picked, setPicked] = useState(new Set())
  const [labelName, setLabelName] = useState('')
  const [env, setEnv] = useState('1')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let on = true
    loadSyncStories()
      .then((s) => on && setStories(s))
      .catch((e) => on && setLoadError(e.message))
    return () => {
      on = false
    }
  }, [])

  const releases = useMemo(() => releaseOptions(stories), [stories])

  // the board changes live (a teammate syncs too) → re-check against it, but
  // a snapshot alone must not re-fetch Jira: tasks are read through a ref
  const tasksRef = useRef(tasks)
  tasksRef.current = tasks
  const boardSig = (tasks || []).map((t) => t.refKey).sort().join(',')

  useEffect(() => {
    if (!release || !stories) return
    let on = true
    setResult(null)
    setFindError(null)
    setProgress('')
    findCandidates({ stories, release, mode, tasks: tasksRef.current, onProgress: (p) => on && setProgress(p) })
      .then((r) => {
        if (!on) return
        setResult(r)
        setPicked(new Set(r.add.map((s) => s.key)))
      })
      .catch((e) => on && setFindError(e.message))
    return () => {
      on = false
    }
  }, [release, mode, stories, boardSig])

  const toggle = (key) =>
    setPicked((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const addCount = result?.add.length || 0
  const chosen = (result?.add || []).filter((s) => picked.has(s.key))
  const allOn = addCount > 0 && chosen.length === addCount
  const someOn = chosen.length > 0 && !allOn

  const sync = async () => {
    if (busy || !chosen.length) return
    setBusy(true)
    try {
      await onSync(chosen.map((s) => taskFromStory(s, { user, label: labelName, env, release })))
    } catch {
      setBusy(false) // the page shows the error; keep the picks for a retry
    }
  }

  const rule =
    mode === 'prefix'
      ? `Stories with a subtask named “${prefix} …”`
      : space
        ? `Stories linking a Confluence page in the “${space}” space`
        : 'Stories linking any Confluence page — no spec space is set'

  // ---- results panel body ----
  let panel
  const inRelease = release && stories ? storiesInRelease(stories, release).length : 0
  if (stories === null) panel = <LoadingPanel title="Loading releases from Jira…" detail="Reading this project's stories" />
  else if (!release) panel = <PanelNote>Pick a release to see which of its stories can be added.</PanelNote>
  else if (findError) panel = <PanelNote tone="danger">{findError}</PanelNote>
  else if (!result)
    panel = (
      <LoadingPanel
        title={progress || 'Finding stories…'}
        detail={`${inRelease} ${inRelease === 1 ? 'story' : 'stories'} in ${release} · this can take a few seconds`}
      />
    )
  else if (!addCount)
    panel = (
      <PanelNote>
        {result.onBoard.length
          ? 'Everything in this release that matches is already on the board.'
          : 'No story in this release matches.'}
      </PanelNote>
    )
  else
    panel = (
      <ul className="max-h-[340px] divide-y divide-line overflow-y-auto">
        {result.add.map((s) => {
          const on = picked.has(s.key)
          return (
            <li key={s.key} className="min-w-0">
              <label
                className={cx(
                  'flex min-w-0 cursor-pointer items-start gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-panel sm:items-center',
                  !on && 'opacity-55',
                )}
              >
                <span className="mt-0.5 sm:mt-0">
                  <Checkbox checked={on} onChange={() => toggle(s.key)} label={`Add ${s.key}`} />
                </span>
                {/* phone: key above a 2-line title; wider: one line */}
                <span className="grid min-w-0 flex-1 gap-0.5 sm:flex sm:items-center sm:gap-3">
                  <span className={cx('shrink-0 text-[13px] font-semibold tabular-nums', on ? 'text-accent-bright' : 'text-muted')}>
                    {s.key}
                  </span>
                  <span className="line-clamp-2 min-w-0 text-ink-soft sm:line-clamp-none sm:flex-1 sm:truncate" title={s.fields.summary}>
                    {s.fields.summary}
                  </span>
                </span>
                {s.fields.status && (
                  <span className="hidden shrink-0 sm:inline">
                    <StatusBadge status={s.fields.status} />
                  </span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
    )

  return (
    <ModalShell title="Sync from Jira" subtitle="Add a release's stories that aren't on the board yet." onClose={onClose} wide hideFooter>
      <div className="grid max-h-[74vh] gap-5 overflow-x-hidden overflow-y-auto pt-1 pr-1">
        {loadError ? (
          <div className="rounded-xl border border-danger bg-danger-soft px-4 py-3 text-[13px] text-danger">
            Couldn't load releases: {loadError}
          </div>
        ) : (
          <>
            {/* 1 · what to look at */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label className={fieldLabel} htmlFor="sync-release">
                  Release
                </label>
                <div className="relative">
                  <select
                    id="sync-release"
                    className={selectCls}
                    value={release}
                    disabled={stories === null}
                    onChange={(e) => setRelease(e.target.value)}
                  >
                    <option value="">{stories === null ? 'Loading releases…' : 'Pick a release…'}</option>
                    {releases.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <Chevron />
                </div>
              </div>
              <div className="min-w-0">
                <span className={fieldLabel}>Match stories by</span>
                <Segmented
                  label="Match stories by"
                  value={mode}
                  onChange={setMode}
                  options={[
                    {
                      value: 'prefix',
                      label: 'BE subtasks',
                      disabled: !prefix,
                      title: prefix ? undefined : 'Set SUBTASK_PREFIX_BE in Settings → Team configuration',
                    },
                    { value: 'spec', label: 'Spec space' },
                  ]}
                />
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted">
              {rule}
              {!prefix && ' · BE subtasks needs SUBTASK_PREFIX_BE (Settings → Team configuration)'}
            </p>

            {/* 2 · what will be added */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-field/60" aria-label="Stories to add">
              <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
                {result && addCount > 0 && (
                  <Checkbox
                    checked={allOn}
                    indeterminate={someOn}
                    onChange={() => setPicked(allOn ? new Set() : new Set(result.add.map((s) => s.key)))}
                    label={allOn ? 'Select none' : 'Select all'}
                  />
                )}
                <span className="text-[13px] font-semibold text-ink">
                  {result && release ? `${addCount} to add` : 'Stories'}
                </span>
                {!result && release && !findError && (
                  <span className="ml-auto rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-bright">Checking Jira</span>
                )}
                {result && (
                  <span className="ml-auto text-xs text-muted tabular-nums">
                    {result.onBoard.length} already on the board · {result.other} don't match
                  </span>
                )}
              </header>
              {panel}
            </section>

            {/* 3 · optional batch details */}
            {addCount > 0 && (
              <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                <div className="min-w-0">
                  <label className={fieldLabel} htmlFor="sync-label">
                    Label <span className="font-normal tracking-normal normal-case">(optional)</span>
                  </label>
                  <div className="relative">
                    <select id="sync-label" className={selectCls} value={labelName} onChange={(e) => setLabelName(e.target.value)}>
                      <option value="">No label — set it later</option>
                      {(labels || []).map((l) => (
                        <option key={l.id} value={l.name}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                    <Chevron />
                  </div>
                </div>
                <div className="sm:w-44">
                  <span className={fieldLabel}>ENV</span>
                  <Segmented label="ENV" value={env} onChange={setEnv} options={ENVS.map((e2) => ({ value: e2, label: e2 }))} />
                </div>
              </div>
            )}
          </>
        )}

        {/* sticky: the Add button stays in reach however long the list is */}
        <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-line bg-panel pt-4">
          <span className="mr-auto flex min-w-0 items-center gap-2 text-xs text-muted">
            <Avatar
              id={user.email}
              name={user.name || emailUsername(user.email || '')}
              className="grid size-6 place-items-center rounded-full text-[10px] font-bold text-bg"
            />
            <span className="min-w-0">
              <span className="text-ink-soft">{emailUsername(user.email || '')}</span> owns the new cards · details stay editable
            </span>
          </span>
          <span className="flex gap-2">
            <button type="button" className={chip} onClick={onClose}>
              Cancel
            </button>
            <button type="button" disabled={busy || !chosen.length} onClick={sync} className={primaryBtn}>
              {busy ? 'Adding…' : chosen.length ? `Add ${chosen.length} to board` : 'Add to board'}
            </button>
          </span>
        </div>
      </div>
    </ModalShell>
  )
}
