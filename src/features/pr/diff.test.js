import { parsePatch, splitPath, expandFull } from './diff.js'

const PATCH = [
  '@@ -10,4 +10,5 @@ export function x() {',
  ' keep',
  '-old line',
  '+new line',
  '+added',
  ' tail',
  '@@ -40,2 +41,2 @@',
  '-a',
  '+b',
  '\\ No newline at end of file',
].join('\n')

describe('parsePatch', () => {
  it('numbers old/new lines per hunk', () => {
    const rows = parsePatch(PATCH)
    expect(rows.map((r) => r.type)).toEqual(['hunk', 'ctx', 'del', 'add', 'add', 'ctx', 'hunk', 'del', 'add', 'meta'])
    expect(rows[1]).toEqual({ type: 'ctx', text: 'keep', oldNo: 10, newNo: 10 })
    expect(rows[2]).toEqual({ type: 'del', text: 'old line', oldNo: 11, newNo: null })
    expect(rows[3]).toEqual({ type: 'add', text: 'new line', oldNo: null, newNo: 11 })
    expect(rows[4]).toMatchObject({ newNo: 12 })
    expect(rows[5]).toEqual({ type: 'ctx', text: 'tail', oldNo: 12, newNo: 13 })
    expect(rows[7]).toMatchObject({ type: 'del', oldNo: 40 })
    expect(rows[8]).toMatchObject({ type: 'add', newNo: 41 })
    expect(rows[9]).toEqual({ type: 'meta', text: '\\ No newline at end of file' })
  })

  it('handles single-line hunks (no ",count"), empty input, and a trailing newline', () => {
    expect(parsePatch('@@ -1 +1 @@\n-a\n+b\n').map((r) => r.type)).toEqual(['hunk', 'del', 'add'])
    expect(parsePatch(null)).toEqual([])
    expect(parsePatch('')).toEqual([])
  })

  it('keeps a real blank context line', () => {
    const rows = parsePatch('@@ -1,3 +1,3 @@\n a\n \n b')
    expect(rows[2]).toEqual({ type: 'ctx', text: '', oldNo: 2, newNo: 2 })
  })
})

describe('splitPath', () => {
  it('splits directory and file name', () => {
    expect(splitPath('src/a/B.jsx')).toEqual({ dir: 'src/a/', base: 'B.jsx' })
    expect(splitPath('README.md')).toEqual({ dir: '', base: 'README.md' })
  })
})

describe('parsePatch hunk counts', () => {
  it('reads start/count (count defaults to 1)', () => {
    expect(parsePatch('@@ -3 +4,0 @@\n-x')[0]).toMatchObject({ oldStart: 3, oldCount: 1, newStart: 4, newCount: 0 })
  })
})

describe('expandFull', () => {
  const view = (rows) => rows.map((r) => `${r.type}:${r.oldNo ?? '-'}:${r.newNo ?? '-'}:${r.text}`)
  it('fills the unchanged lines around and between hunks with the right numbers', () => {
    const file = 'a\nB\nc\nd\ne\nf\ng\nh2\ni\nj\n'
    const patch = '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -7,4 +7,4 @@\n g\n-h\n+h2\n i\n j'
    expect(view(expandFull(patch, file))).toEqual([
      'ctx:1:1:a', 'del:2:-:b', 'add:-:2:B', 'ctx:3:3:c',
      'ctx:4:4:d', 'ctx:5:5:e', 'ctx:6:6:f',
      'ctx:7:7:g', 'del:8:-:h', 'add:-:8:h2', 'ctx:9:9:i', 'ctx:10:10:j',
    ])
  })
  it('shifts old numbers after lines were added or removed', () => {
    // 2 lines inserted after line 1, then the file goes on
    expect(view(expandFull('@@ -1,0 +2,2 @@\n+x\n+y', 'a\nx\ny\nb\n'))).toEqual(['ctx:1:1:a', 'add:-:2:x', 'add:-:3:y', 'ctx:2:4:b'])
    // line 2 deleted
    expect(view(expandFull('@@ -2,1 +1,0 @@\n-gone', 'a\nb\n'))).toEqual(['ctx:1:1:a', 'del:2:-:gone', 'ctx:3:2:b'])
  })
  it('works without a trailing newline and with an empty patch', () => {
    expect(view(expandFull('', 'a\nb'))).toEqual(['ctx:1:1:a', 'ctx:2:2:b'])
  })
})
