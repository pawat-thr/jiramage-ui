import {
  parsePrUrl,
  prKey,
  isAllowedRepo,
  buildPrQuery,
  normalizePr,
  aliasErrors,
  ghToJiramageStatus,
  prUrlsOf,
  allMergedOnGithub,
  autoMergeCandidates,
} from './github.js'

const node = (over = {}) => ({
  title: 'Fix checkout',
  url: 'https://github.com/o/r/pull/7',
  state: 'OPEN',
  isDraft: false,
  merged: false,
  additions: 120,
  deletions: 30,
  changedFiles: 6,
  headRefName: 'feature/x',
  baseRefName: 'main',
  author: { login: 'bank' },
  reviewDecision: null,
  latestOpinionatedReviews: { nodes: [] },
  reviewRequests: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
  ...over,
})

describe('parsePrUrl', () => {
  it('reads owner/repo/number from PR links and their sub-pages', () => {
    expect(parsePrUrl('https://github.com/Org-1/my.repo/pull/123')).toEqual({ owner: 'Org-1', repo: 'my.repo', number: 123 })
    expect(parsePrUrl(' https://www.github.com/o/r/pull/9/files?w=1#diff ')).toEqual({ owner: 'o', repo: 'r', number: 9 })
  })
  it('rejects non-PR or non-github links', () => {
    for (const u of [
      '',
      'not a url',
      'https://github.com/o/r/issues/1',
      'https://github.com/o/r/pull/abc',
      'https://gitlab.com/o/r/pull/1',
      'https://github.com.evil.io/o/r/pull/1',
      'javascript:alert(1)',
    ])
      expect(parsePrUrl(u)).toBeNull()
  })
  it('gives one key per PR whatever the casing / URL variant', () => {
    expect(prKey(parsePrUrl('https://github.com/O/R/pull/1'))).toBe(prKey(parsePrUrl('https://github.com/o/r/pull/1/files')))
  })
})

describe('isAllowedRepo', () => {
  it('checks the lower-cased GITHUB_REPOS list; empty list = no extra limit', () => {
    const ref = parsePrUrl('https://github.com/Org/Repo/pull/1')
    expect(isAllowedRepo(ref, ['org/repo'])).toBe(true)
    expect(isAllowedRepo(ref, ['org/other'])).toBe(false)
    expect(isAllowedRepo(ref, [])).toBe(true)
  })
})

describe('buildPrQuery', () => {
  it('aliases each PR and passes names as variables, never in the query text', () => {
    const { query, variables } = buildPrQuery([
      { owner: 'o', repo: 'r', number: 1 },
      { owner: 'x"){evil}', repo: 'y', number: 2 },
    ])
    expect(query).toMatch(/^query Prs\(/)
    expect(query).toContain('p0: repository(owner: $o0, name: $r0)')
    expect(query).toContain('p1: repository(owner: $o1, name: $r1)')
    expect(query).not.toContain('evil')
    expect(query).not.toMatch(/mutation/)
    expect(variables).toEqual({ o0: 'o', r0: 'r', n0: 1, o1: 'x"){evil}', r1: 'y', n1: 2 })
  })
})

describe('normalizePr', () => {
  it('maps state, CI, size and branch', () => {
    const pr = normalizePr(node())
    expect(pr).toMatchObject({ state: 'open', ci: 'passing', additions: 120, deletions: 30, changedFiles: 6, head: 'feature/x', base: 'main', author: 'bank', review: 'none' })
    expect(normalizePr(node({ isDraft: true })).state).toBe('draft')
    expect(normalizePr(node({ state: 'MERGED', merged: true })).state).toBe('merged')
    expect(normalizePr(node({ state: 'CLOSED' })).state).toBe('closed')
  })
  it('maps CI rollup states (and missing checks → null)', () => {
    const ci = (state) => normalizePr(node({ commits: { nodes: [{ commit: { statusCheckRollup: state && { state } } }] } })).ci
    expect(ci('FAILURE')).toBe('failing')
    expect(ci('ERROR')).toBe('failing')
    expect(ci('PENDING')).toBe('running')
    expect(ci(null)).toBeNull()
    expect(normalizePr(node({ commits: null })).ci).toBeNull()
  })
  it('reads reviews: changes requested beats approvals; approvals without branch rules count', () => {
    const reviews = (nodes, reviewDecision = null) =>
      normalizePr(node({ reviewDecision, latestOpinionatedReviews: { nodes } }))
    const a = reviews([{ state: 'APPROVED', author: { login: 'peradone' } }])
    expect(a.review).toBe('approved')
    expect(a.approvedBy).toEqual(['peradone'])
    const c = reviews([
      { state: 'APPROVED', author: { login: 'peradone' } },
      { state: 'CHANGES_REQUESTED', author: { login: 'tanawat' } },
    ])
    expect(c.review).toBe('changes_requested')
    expect(c.changesBy).toEqual(['tanawat'])
    expect(reviews([], 'REVIEW_REQUIRED').review).toBe('review_required')
  })
  it('lists requested users and teams', () => {
    const pr = normalizePr(
      node({ reviewRequests: { nodes: [{ requestedReviewer: { login: 'peradone' } }, { requestedReviewer: { name: 'backend' } }, { requestedReviewer: null }] } }),
    )
    expect(pr.requested).toEqual(['peradone', 'backend'])
  })
})

describe('aliasErrors', () => {
  it('only fails a PR for errors on the repository / pullRequest node', () => {
    expect(
      aliasErrors([
        { path: ['p0'], type: 'NOT_FOUND' },
        { path: ['p1', 'pullRequest'], type: 'NOT_FOUND' },
        { path: ['p2', 'pullRequest'], type: 'FORBIDDEN' },
        { path: ['p3', 'pullRequest', 'commits', 'nodes', 0, 'commit', 'statusCheckRollup'], type: 'FORBIDDEN' },
        { message: 'no path' },
      ]),
    ).toEqual({ p0: 'repo_not_visible', p1: 'not_found', p2: 'no_access' })
  })
})

describe('ghToJiramageStatus', () => {
  const pr = (over) => ({ ...normalizePr(node()), ...over })
  it('follows the Level 2 mapping table', () => {
    expect(ghToJiramageStatus(pr({ state: 'merged' }))).toBe('merged')
    expect(ghToJiramageStatus(pr({ state: 'closed' }))).toBeNull()
    expect(ghToJiramageStatus(pr({ review: 'changes_requested' }))).toBe('changes_requested')
    expect(ghToJiramageStatus(pr({ review: 'approved' }))).toBe('approved')
    expect(ghToJiramageStatus(pr({ requested: ['x'] }))).toBe('in_review')
    expect(ghToJiramageStatus(pr({ state: 'draft' }))).toBe('open')
    expect(ghToJiramageStatus(null)).toBeNull()
  })
})

describe('prUrlsOf', () => {
  it('main link first, then extras (legacy secondUrl too), blanks dropped', () => {
    expect(prUrlsOf({ mainUrl: 'a', extraPrs: ['b', ''] })).toEqual(['a', 'b'])
    expect(prUrlsOf({ mainUrl: 'a', secondUrl: 'c' })).toEqual(['a', 'c'])
    expect(prUrlsOf({})).toEqual([])
  })
})

describe('auto Merged (Level 2, merged only)', () => {
  const merged = { ok: true, pr: { state: 'merged' } }
  const open = { ok: true, pr: { state: 'open' } }
  const byUrl = { a: merged, b: merged, c: open }
  const card = (over) => ({ id: 'x', status: 'approved', authorEmail: 'owner@x', reviewers: ['rev@x'], mainUrl: 'a', ...over })

  it('needs EVERY linked PR merged, with data for each', () => {
    expect(allMergedOnGithub(card({ extraPrs: ['b'] }), byUrl)).toBe(true)
    expect(allMergedOnGithub(card({ extraPrs: ['c'] }), byUrl)).toBe(false)
    expect(allMergedOnGithub(card({ extraPrs: ['unknown'] }), byUrl)).toBe(false)
    expect(allMergedOnGithub(card({ mainUrl: '' }), byUrl)).toBe(false)
  })

  it('only the owner or a reviewer does the write (what the rules allow)', () => {
    const prs = [card()]
    expect(autoMergeCandidates(prs, byUrl, 'owner@x')).toHaveLength(1)
    expect(autoMergeCandidates(prs, byUrl, 'rev@x')).toHaveLength(1)
    expect(autoMergeCandidates(prs, byUrl, 'other@x')).toHaveLength(0)
  })

  it('skips cards already Merged or not merged on GitHub', () => {
    expect(autoMergeCandidates([card({ status: 'merged' }), card({ mainUrl: 'c' })], byUrl, 'owner@x')).toEqual([])
    expect(autoMergeCandidates(null, byUrl, 'owner@x')).toEqual([])
  })
})
