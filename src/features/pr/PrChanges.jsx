import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchGithubFiles, fetchGithubBlob } from '../../services/githubApi.js'
import { parsePatch, expandFull, splitPath, FILE_STATUS } from './diff.js'
import { parsePrUrl, GH_ERROR_TEXT } from './github.js'
import Spinner from '../../components/common/Spinner.jsx'
import { card, chip, chipOn, cx, miniBtn } from '../../utils/ui.js'

const ROW_LIMIT = 400 // diff rows shown before "Show all"
const FULL_LIMIT = 2000 // full-file rows before "Show all" (a 10k-line file stays smooth)
const AUTO_EXPAND = 3 // small PRs open every file straight away

const ROW_CLS = {
  add: 'bg-success-soft',
  del: 'bg-danger-soft',
  hunk: 'bg-blue-soft text-blue',
  meta: 'text-muted italic',
  ctx: '',
}
const SIGN = { add: '+', del: '−', ctx: ' ' }

// statuses where "the whole file" means something beyond the patch itself
// (added / removed files are already shown in full by their diff)
const FULLABLE = new Set(['modified', 'changed', 'renamed', 'copied'])
const BLOB_ERRORS = {
  too_large: 'This file is too big to show in full here.',
  binary: 'Binary file — nothing to show.',
}

function Diff({ patch, filesUrl, prUrl, sha, status }) {
  const diffRows = useMemo(() => parsePatch(patch), [patch])
  const [all, setAll] = useState(false)
  // "Show full file": nothing is fetched until the button is pressed; the
  // text is kept so toggling back and forth is instant
  const [full, setFull] = useState(false)
  const [blob, setBlob] = useState(null) // null | 'loading' | { text } | { error }
  const fullRows = useMemo(() => (blob?.text != null ? expandFull(patch, blob.text) : null), [patch, blob])
  const canFull = Boolean(patch && sha && prUrl && FULLABLE.has(status))
  // a new push changes the file's blob → the kept text is stale
  const shaRef = useRef(sha)
  shaRef.current = sha
  useEffect(() => {
    setBlob(null)
    setFull(false)
  }, [sha])

  const toggleFull = async () => {
    if (full) return setFull(false)
    setFull(true)
    if (blob === 'loading' || (blob && !blob.error)) return // in flight / kept
    const want = sha
    setBlob('loading')
    let next
    try {
      const res = await fetchGithubBlob(prUrl, want)
      next = res.ok ? { text: res.text } : { error: BLOB_ERRORS[res.error] || GH_ERROR_TEXT[res.error] || 'Could not load the file.' }
    } catch (e) {
      next = { error: e.message }
    }
    if (shaRef.current === want) setBlob(next) // a push landed meanwhile → drop the old file
  }
  const limit = full ? FULL_LIMIT : ROW_LIMIT
  const rows = full && fullRows ? fullRows : diffRows
  if (!patch)
    return (
      <p className="border-t border-line px-4 py-3 text-xs text-muted">
        No diff to show here (binary, very large, or a rename only).{' '}
        <a href={filesUrl} target="_blank" rel="noreferrer" className="text-accent-bright hover:underline">
          Open on GitHub
        </a>
      </p>
    )
  const shown = all ? rows : rows.slice(0, limit)
  return (
    <div className="border-t border-line">
      {canFull && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel-soft px-3 py-1.5">
          <span className="min-w-0 flex-1 text-xs text-muted">
            {full && blob === 'loading' ? (
              <span className="inline-flex items-center gap-2" role="status">
                <span className="size-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                Loading the full file…
              </span>
            ) : full && blob?.error ? (
              <span className="text-amber">{blob.error}</span>
            ) : full ? (
              `Full file · ${fullRows?.filter((r) => r.type !== 'del').length ?? 0} lines`
            ) : (
              'Only the changed parts'
            )}
          </span>
          <button className={miniBtn} onClick={toggleFull} aria-pressed={full}>
            {full ? 'Show changes only' : 'Show full file'}
          </button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse font-mono text-[12px] leading-[1.6] [tab-size:4]">
          <tbody>
            {shown.map((r, i) =>
              r.type === 'hunk' || r.type === 'meta' ? (
                <tr key={i} className={ROW_CLS[r.type]}>
                  <td colSpan={4} className="px-3 py-0.5 whitespace-pre">
                    {r.text}
                  </td>
                </tr>
              ) : (
                <tr key={i} className={ROW_CLS[r.type]}>
                  <td className="w-px px-2 text-right text-muted select-none">{r.oldNo ?? ''}</td>
                  <td className="w-px px-2 text-right text-muted select-none">{r.newNo ?? ''}</td>
                  <td
                    className={cx(
                      'w-px pl-1 select-none',
                      r.type === 'add' ? 'text-success-bright' : r.type === 'del' ? 'text-danger' : 'text-muted',
                    )}
                  >
                    {SIGN[r.type]}
                  </td>
                  <td className="pr-4 whitespace-pre text-ink">{r.text || ' '}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {rows.length > limit && !all && (
        <button onClick={() => setAll(true)} className="w-full border-t border-line py-2 text-xs text-accent-bright hover:bg-field">
          Show all {rows.length} lines
        </button>
      )}
    </div>
  )
}

function FileRow({ f, open, onToggle, filesUrl, prUrl }) {
  const st = FILE_STATUS[f.status] || FILE_STATUS.modified
  const { dir, base } = splitPath(f.filename)
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-field"
      >
        <svg
          viewBox="0 0 16 16"
          className={cx('size-3 shrink-0 text-muted transition-transform', open && 'rotate-90')}
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M6 3l5 5-5 5z" />
        </svg>
        <span
          title={st.label}
          className={cx('grid size-5 shrink-0 place-items-center rounded-md border text-[10px] font-bold', st.cls)}
        >
          {st.letter}
        </span>
        <span className="min-w-0 flex-1 font-mono text-[12.5px] [overflow-wrap:anywhere]">
          {f.previousFilename && <span className="text-muted">{withBreaks(f.previousFilename)} → </span>}
          <span className="text-muted">{withBreaks(dir)}</span>
          <span className="text-ink">{base}</span>
        </span>
        <span className="shrink-0 text-xs tabular-nums">
          <span className="text-success-bright">+{f.additions}</span>{' '}
          <span className="text-danger">−{f.deletions}</span>
        </span>
      </button>
      {open && <Diff patch={f.patch} filesUrl={filesUrl} prUrl={prUrl} sha={f.sha} status={f.status} />}
    </div>
  )
}

// long paths wrap at "/" on phones instead of mid-name
const withBreaks = (path) =>
  path.split('/').flatMap((part, i, a) => (i < a.length - 1 ? [part + '/', <wbr key={i} />] : [part]))

const tabLabel = (url, i) => {
  const ref = parsePrUrl(url)
  return `${i === 0 ? 'Main' : `PR ${i + 1}`}${ref ? ` · ${ref.repo} #${ref.number}` : ''}`
}

// "Changes" card on PR detail: files changed + per-file diff, read live from
// GitHub (as the signed-in user). Shown only once GitHub answered for at
// least one linked PR — i.e. the user is connected and can see it.
export default function PrChanges({ urls, ghByUrl, connected = false }) {
  const visible = urls.filter((u) => ghByUrl[u]?.ok)
  const [picked, setPicked] = useState(null)
  const url = visible.includes(picked) ? picked : visible[0]
  // reload when the PR moves on GitHub (new push, merge…)
  const version = url ? ghByUrl[url].pr.updatedAt : null
  const [data, setData] = useState(null) // null = loading
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(() => new Set())
  const loadedUrl = useRef(null)

  useEffect(() => {
    if (!url) return
    let alive = true
    setError(null)
    fetchGithubFiles(url)
      .then((res) => {
        if (!alive) return
        if (!res.ok) return setError(GH_ERROR_TEXT[res.error] || 'Could not load the files from GitHub')
        // a refresh keeps what's open; a different PR starts fresh
        if (loadedUrl.current !== url)
          setOpen(new Set(res.files.length <= AUTO_EXPAND ? res.files.map((f) => f.filename) : []))
        loadedUrl.current = url
        setData({ ...res, url })
      })
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [url, version])

  if (!url) {
    // opened card whose GitHub data is still on its way → spinner card
    const waiting = connected && urls.some((u) => parsePrUrl(u) && !ghByUrl[u])
    return waiting ? (
      <div className={cx(card, 'min-w-0 p-5')} data-testid="pr-changes">
        <h3 className="text-sm font-semibold">Changes</h3>
        <Spinner label="Loading from GitHub…" className="py-8 text-[13px]" />
      </div>
    ) : null
  }
  const current = data?.url === url ? data : null
  const files = current?.files || []
  const adds = files.reduce((n, f) => n + f.additions, 0)
  const dels = files.reduce((n, f) => n + f.deletions, 0)
  const toggle = (name) =>
    setOpen((s) => {
      const n = new Set(s)
      n.has(name) ? n.delete(name) : n.add(name)
      return n
    })
  const allOpen = files.length > 0 && files.every((f) => open.has(f.filename))

  return (
    <div className={cx(card, 'min-w-0 p-5')} data-testid="pr-changes">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="text-sm font-semibold">
          Changes {current && <span className="text-muted">({files.length} file{files.length === 1 ? '' : 's'})</span>}
        </h3>
        {current && (
          <span className="text-xs tabular-nums">
            <span className="text-success-bright">+{adds}</span> <span className="text-danger">−{dels}</span>
          </span>
        )}
        <span className="flex-1" />
        {files.length > 1 && (
          <button
            className={miniBtn}
            onClick={() => setOpen(allOpen ? new Set() : new Set(files.map((f) => f.filename)))}
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {visible.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {visible.map((u, i) => (
            <button key={u} className={cx(chip, 'py-1! text-xs!', u === url && chipOn)} onClick={() => setPicked(u)}>
              {tabLabel(u, urls.indexOf(u))}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 grid gap-2">
        {error ? (
          <p className="text-[13px] text-amber">{error}</p>
        ) : !current ? (
          <Spinner label="Loading files from GitHub…" className="py-8 text-[13px]" />
        ) : !files.length ? (
          <p className="text-[13px] text-muted">No file changes in this PR.</p>
        ) : (
          files.map((f) => (
            <FileRow
              key={f.filename}
              f={f}
              open={open.has(f.filename)}
              onToggle={() => toggle(f.filename)}
              filesUrl={`${url.replace(/\/pull\/(\d+).*$/, '/pull/$1')}/files`}
              prUrl={url}
            />
          ))
        )}
        {current?.omitted > 0 && (
          <p className="text-xs text-muted">
            {current.omitted} large diff{current.omitted === 1 ? '' : 's'} not loaded here — open them on GitHub.
          </p>
        )}
        {current?.capped && <p className="text-xs text-muted">GitHub lists at most 3,000 files per PR.</p>}
      </div>
    </div>
  )
}
