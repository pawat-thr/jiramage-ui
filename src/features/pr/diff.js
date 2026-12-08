// Unified-diff patch (one file, as GitHub's "files" API returns it) → rows
// with old/new line numbers for the PR detail "Changes" view. Pure.
//
//   { type: 'hunk', text, oldStart, oldCount, newStart, newCount }   @@ -10,7 +10,8 @@ fn()
//   { type: 'ctx' | 'add' | 'del', text, oldNo, newNo }
//   { type: 'meta', text }                       \ No newline at end of file
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

export function parsePatch(patch) {
  const rows = []
  if (!patch) return rows
  let oldNo = 0
  let newNo = 0
  for (const line of patch.split('\n')) {
    const h = HUNK.exec(line)
    if (h) {
      oldNo = Number(h[1])
      newNo = Number(h[3])
      rows.push({
        type: 'hunk',
        text: line,
        oldStart: oldNo,
        oldCount: h[2] == null ? 1 : Number(h[2]),
        newStart: newNo,
        newCount: h[4] == null ? 1 : Number(h[4]),
      })
    } else if (line.startsWith('+')) rows.push({ type: 'add', text: line.slice(1), oldNo: null, newNo: newNo++ })
    else if (line.startsWith('-')) rows.push({ type: 'del', text: line.slice(1), oldNo: oldNo++, newNo: null })
    else if (line.startsWith('\\')) rows.push({ type: 'meta', text: line })
    else if (rows.length) rows.push({ type: 'ctx', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ })
  }
  // a trailing "\n" leaves one empty context row past the last hunk — drop it
  const last = rows[rows.length - 1]
  if (last?.type === 'ctx' && last.text === '' && patch.endsWith('\n')) rows.pop()
  return rows
}

// "src/features/pr/PrDetail.jsx" → { dir: 'src/features/pr/', base: 'PrDetail.jsx' }
export function splitPath(path) {
  const i = (path || '').lastIndexOf('/')
  return i < 0 ? { dir: '', base: path || '' } : { dir: path.slice(0, i + 1), base: path.slice(i + 1) }
}

export const FILE_STATUS = {
  added: { letter: 'A', label: 'Added', cls: 'border-success/50 bg-success-soft text-success-bright' },
  removed: { letter: 'D', label: 'Deleted', cls: 'border-danger/50 bg-danger-soft text-danger' },
  modified: { letter: 'M', label: 'Modified', cls: 'border-amber/50 bg-amber-soft text-amber' },
  changed: { letter: 'M', label: 'Changed', cls: 'border-amber/50 bg-amber-soft text-amber' },
  renamed: { letter: 'R', label: 'Renamed', cls: 'border-blue/50 bg-blue-soft text-blue' },
  copied: { letter: 'C', label: 'Copied', cls: 'border-blue/50 bg-blue-soft text-blue' },
  unchanged: { letter: '·', label: 'Unchanged', cls: 'border-line bg-field text-muted' },
}

// "Show full file": the WHOLE new file with the patch's changes in place.
// `text` = the file at the PR head. Lines outside the hunks become context
// rows (old line number = new + the running offset); hunk rows come from the
// patch as-is (deleted lines only exist there). Hunk headers are dropped —
// nothing is hidden any more.
export function expandFull(patch, text) {
  const lines = String(text ?? '').split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop() // trailing newline
  const rows = parsePatch(patch)
  const out = []
  let next = 1 // next new-file line to emit
  let offset = 0 // oldNo - newNo outside hunks
  const fill = (upTo) => {
    for (; next <= Math.min(upTo, lines.length); next++)
      out.push({ type: 'ctx', text: lines[next - 1], oldNo: next + offset, newNo: next })
  }
  for (let i = 0; i < rows.length; i++) {
    const h = rows[i]
    if (h.type !== 'hunk') continue
    // a pure-insertion hunk "+n,0"/"-n,0" points AT the line before it
    fill(h.newCount === 0 ? h.newStart : h.newStart - 1)
    for (i++; i < rows.length && rows[i].type !== 'hunk'; i++) out.push(rows[i])
    i--
    next = h.newStart + h.newCount + (h.newCount === 0 ? 1 : 0)
    offset = h.oldStart + h.oldCount + (h.oldCount === 0 ? 1 : 0) - next
  }
  fill(lines.length)
  return out
}
