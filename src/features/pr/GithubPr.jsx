import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { githubConnectUrl } from '../../services/githubApi.js'
import { GH_ERROR_TEXT } from './github.js'
import { chip, cx } from '../../utils/ui.js'

// GitHub's mark (used per GitHub's logo guidelines for "connect" buttons).
export function GithubMark({ className = 'size-4' }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

const STATE = {
  draft: { label: 'Draft', cls: 'border-line-strong bg-slate-soft text-slate' },
  open: { label: 'Open', cls: 'border-success/50 bg-success-soft text-success-bright' },
  merged: { label: 'Merged', cls: 'border-violet/50 bg-violet-soft text-violet' },
  closed: { label: 'Closed', cls: 'border-danger/50 bg-danger-soft text-danger' },
}
const CI = {
  passing: { label: 'Checks passing', dot: 'bg-success' },
  failing: { label: 'Checks failing', dot: 'bg-danger' },
  running: { label: 'Checks running', dot: 'bg-amber animate-pulse' },
}

const names = (a) => (a.length > 2 ? `${a.slice(0, 2).join(', ')} +${a.length - 2}` : a.join(', '))

function reviewText(pr) {
  if (pr.review === 'changes_requested')
    return { text: `Changes requested${pr.changesBy.length ? ` by ${names(pr.changesBy)}` : ''}`, cls: 'text-amber' }
  if (pr.review === 'approved')
    return { text: `Approved${pr.approvedBy.length ? ` by ${names(pr.approvedBy)}` : ''}`, cls: 'text-success-bright' }
  if (pr.requested.length) return { text: `Waiting on ${names(pr.requested)}`, cls: 'text-ink-soft' }
  if (pr.review === 'review_required') return { text: 'Review required', cls: 'text-ink-soft' }
  return null
}

const ago = (iso) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (!(s >= 0)) return ''
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

// One PR's live GitHub state. `result` = { ok, pr } | { ok:false, error } |
// undefined (not loaded yet → nothing, so board cards don't jump around;
// `loading` shows a small spinner instead, used on the opened card).
export function GhStrip({ result, detail = false, loading = false }) {
  if (!result && loading)
    return (
      <div className="mt-2 flex items-center gap-2 text-xs text-muted" role="status">
        <span className="size-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
        Loading from GitHub…
      </div>
    )
  if (!result || result.error === 'not_github') return null
  if (!result.ok)
    return (
      <div className="mt-2 flex items-center gap-1.5 text-xs text-muted">
        <GithubMark className="size-3.5" />
        {GH_ERROR_TEXT[result.error] || 'Unavailable on GitHub'}
      </div>
    )
  const { pr } = result
  const st = STATE[pr.state] || STATE.open
  const ci = CI[pr.ci]
  const rv = pr.state === 'merged' || pr.state === 'closed' ? null : reviewText(pr)
  return (
    <div className="mt-2 grid gap-1.5" data-testid="gh-strip">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-[2px] font-medium', st.cls)}>
          <GithubMark className="size-3" />
          {st.label}
        </span>
        {ci && (
          <span className="inline-flex items-center gap-1.5 text-ink-soft">
            <span className={cx('size-2 rounded-full', ci.dot)} />
            {ci.label}
          </span>
        )}
        {rv && <span className={rv.cls}>{rv.text}</span>}
        <span className="text-muted tabular-nums">
          <span className="text-success-bright">+{pr.additions}</span>{' '}
          <span className="text-danger">−{pr.deletions}</span> · {pr.changedFiles} file{pr.changedFiles === 1 ? '' : 's'}
        </span>
      </div>
      {detail && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {pr.head && (
            <span className="min-w-0 font-mono break-all">
              {pr.head} → {pr.base}
            </span>
          )}
          {pr.author && <span>opened by @{pr.author}</span>}
          {pr.updatedAt && <span>updated {ago(pr.updatedAt)} on GitHub</span>}
        </div>
      )}
    </div>
  )
}

// Toolbar control: "Connect GitHub" → GitHub's Authorize page and back;
// connected = "@login" with a small menu to disconnect. Hidden when the
// server has no GitHub app configured.
export function GithubConnect({ gh, onDisconnect, onError }) {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    const off = (e) => !box.current?.contains(e.target) && setOpen(false)
    document.addEventListener('mousedown', off)
    return () => document.removeEventListener('mousedown', off)
  }, [open])

  if (!gh?.configured) return null
  if (gh.configError)
    return (
      <button
        className={cx(chip, 'inline-flex items-center gap-1.5 border-amber/50! text-amber!')}
        title={gh.configError}
        onClick={() => onError?.(gh.configError)}
      >
        <GithubMark className="size-3.5" />
        GitHub setup needed
      </button>
    )
  if (!gh.connected)
    return (
      <a
        href={githubConnectUrl(location.pathname)}
        className={cx(chip, 'inline-flex items-center gap-1.5')}
        title="Sign in with GitHub to see live PR status, checks and reviews"
      >
        <GithubMark className="size-3.5" />
        Connect GitHub
      </a>
    )
  return (
    <div className="relative" ref={box}>
      <button
        className={cx(chip, 'inline-flex items-center gap-1.5')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Connected to GitHub"
      >
        {gh.avatarUrl ? (
          <img src={gh.avatarUrl} alt="" className="size-4 rounded-full" />
        ) : (
          <GithubMark className="size-3.5" />
        )}
        @{gh.login}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1.5 w-60 animate-pop rounded-xl border border-line bg-panel p-3 shadow-lift">
          <p className="text-xs text-muted">Signed in to GitHub as</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-ink">@{gh.login}</p>
          <p className="mt-2 text-xs text-muted">
            Read-only: jiramage only reads PRs{gh.repos?.length ? ` in ${gh.repos.length} configured repos` : ''}.
          </p>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onDisconnect()
                setOpen(false)
              } finally {
                setBusy(false)
              }
            }}
            className="mt-3 w-full rounded-lg border border-line bg-field px-3 py-1.5 text-xs text-ink-soft hover:border-danger hover:text-danger disabled:opacity-60"
          >
            {busy ? 'Disconnecting…' : 'Disconnect GitHub'}
          </button>
        </div>
      )}
    </div>
  )
}
