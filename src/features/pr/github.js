// GitHub PR helpers — PURE (no fetch, no React), shared by the dev-server
// plugin (server/githubPlugin.js builds + normalizes the GraphQL) and the
// browser (parsing links, the mismatch hint). PR Review ↔ GitHub, Level 1:
// docs/PLAN-PR-GITHUB.md.

// owner / repo names GitHub allows: letters, digits, "-", "_", "."
const NAME = /^[A-Za-z0-9_.-]+$/

// https://github.com/<owner>/<repo>/pull/<n>[/files|/commits|…][?…][#…]
// → { owner, repo, number } | null
export function parsePrUrl(url) {
  let u
  try {
    u = new URL(String(url || '').trim())
  } catch {
    return null
  }
  if (!/^https?:$/.test(u.protocol)) return null
  if (!/^(www\.)?github\.com$/i.test(u.hostname)) return null
  const [owner, repo, kind, num] = u.pathname.split('/').filter(Boolean)
  if (kind !== 'pull' || !/^\d{1,9}$/.test(num || '')) return null
  if (!NAME.test(owner || '') || !NAME.test(repo || '')) return null
  return { owner, repo, number: Number(num) }
}

export const repoKey = (ref) => `${ref.owner}/${ref.repo}`.toLowerCase()
// stable id for one PR, whatever URL variant it was pasted as
export const prKey = (ref) => `${repoKey(ref)}#${ref.number}`

// GITHUB_REPOS allowlist (already lower-cased). Empty list = no extra limit:
// the signed-in user's token only reaches repos the GitHub App is installed on
// AND that user can see anyway.
export const isAllowedRepo = (ref, allow) => !allow?.length || allow.includes(repoKey(ref))

const PR_FIELDS = `
  title url state isDraft merged mergedAt updatedAt
  additions deletions changedFiles headRefName baseRefName
  author { login avatarUrl }
  reviewDecision
  latestOpinionatedReviews(first: 20, writersOnly: true) { nodes { state author { login } } }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
`

// ONE GraphQL request for many PRs: alias p0..pN, values passed as VARIABLES
// (never interpolated into the query text). Read-only by construction.
export function buildPrQuery(refs) {
  const defs = []
  const parts = []
  const variables = {}
  refs.forEach((r, i) => {
    defs.push(`$o${i}: String!, $r${i}: String!, $n${i}: Int!`)
    parts.push(`p${i}: repository(owner: $o${i}, name: $r${i}) { pullRequest(number: $n${i}) { ...Pr } }`)
    Object.assign(variables, { [`o${i}`]: r.owner, [`r${i}`]: r.repo, [`n${i}`]: r.number })
  })
  const query = `query Prs(${defs.join(', ')}) {\n${parts.join('\n')}\n}\nfragment Pr on PullRequest {${PR_FIELDS}}`
  return { query, variables }
}

const CI = { SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'running', EXPECTED: 'running' }

// GraphQL PullRequest node → the small shape the UI renders.
export function normalizePr(n) {
  const reviews = n.latestOpinionatedReviews?.nodes || []
  const by = (state) => reviews.filter((r) => r.state === state).map((r) => r.author?.login).filter(Boolean)
  const approvedBy = by('APPROVED')
  const changesBy = by('CHANGES_REQUESTED')
  const requested = (n.reviewRequests?.nodes || [])
    .map((r) => r.requestedReviewer?.login || r.requestedReviewer?.name)
    .filter(Boolean)
  const review =
    n.reviewDecision === 'CHANGES_REQUESTED' || changesBy.length
      ? 'changes_requested'
      : n.reviewDecision === 'APPROVED' || (!n.reviewDecision && approvedBy.length)
        ? 'approved'
        : n.reviewDecision === 'REVIEW_REQUIRED'
          ? 'review_required'
          : 'none'
  const rollup = n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state
  return {
    title: n.title || '',
    url: n.url || '',
    state: n.merged || n.state === 'MERGED' ? 'merged' : n.state === 'CLOSED' ? 'closed' : n.isDraft ? 'draft' : 'open',
    mergedAt: n.mergedAt || null,
    updatedAt: n.updatedAt || null,
    additions: n.additions ?? 0,
    deletions: n.deletions ?? 0,
    changedFiles: n.changedFiles ?? 0,
    head: n.headRefName || '',
    base: n.baseRefName || '',
    author: n.author?.login || '',
    review,
    approvedBy,
    changesBy,
    requested,
    ci: CI[rollup] || null,
  }
}

// GraphQL errors → a per-alias code. Only errors ON the repository or the
// pullRequest node fail the whole PR; a deeper one (e.g. checks hidden by a
// missing permission) just leaves that field null.
// A PRIVATE repo the GitHub App isn't installed on answers exactly like a
// missing repo (GitHub never leaks private repos) → 'repo_not_visible', so the
// card can point at the real fix (install the app on that repo).
export function aliasErrors(errors) {
  const out = {}
  for (const e of errors || []) {
    const [alias, field, ...rest] = e.path || []
    if (!alias || rest.length || (field && field !== 'pullRequest')) continue
    out[alias] = e.type === 'FORBIDDEN' ? 'no_access' : field ? 'not_found' : 'repo_not_visible'
  }
  return out
}

// Where jiramage's manual status SHOULD be, per GitHub (Level 2 mapping;
// Level 1 only uses it for the "Merged on GitHub" hint). null = no opinion
// (closed without merge has no jiramage status yet).
export function ghToJiramageStatus(pr) {
  if (!pr) return null
  if (pr.state === 'merged') return 'merged'
  if (pr.state === 'closed') return null
  if (pr.review === 'changes_requested') return 'changes_requested'
  if (pr.review === 'approved') return 'approved'
  if (pr.requested.length || pr.approvedBy.length || pr.changesBy.length) return 'in_review'
  return 'open'
}

// All GitHub PR links of a board card (main first, then extras).
export const prUrlsOf = (pr) =>
  [pr.mainUrl, ...(pr.extraPrs || (pr.secondUrl ? [pr.secondUrl] : []))].filter(Boolean)

// Every linked PR is merged on GitHub (and we actually have data for each).
export const allMergedOnGithub = (pr, byUrl) => {
  const urls = prUrlsOf(pr)
  return urls.length > 0 && urls.every((u) => byUrl[u]?.ok && byUrl[u].pr.state === 'merged')
}

// Auto "Merged" (Level 2, merged only): board cards whose linked PRs are ALL
// merged on GitHub but aren't Merged here. Only the owner's or a reviewer's
// browser does the write — exactly who firestore.rules lets change status,
// so no rules change is needed. GitHub wins for Merged: a card set back by
// hand flips to Merged again while its PRs stay merged.
export const autoMergeCandidates = (prs, byUrl, email) =>
  (prs || []).filter(
    (pr) =>
      pr.status !== 'merged' &&
      (pr.authorEmail === email || (pr.reviewers || []).includes(email)) &&
      allMergedOnGithub(pr, byUrl),
  )

export const GH_ERROR_TEXT = {
  repo_not_allowed: 'Repo not in GITHUB_REPOS',
  repo_not_visible: 'GitHub App can’t see this repo — install the app on it',
  not_found: 'PR number not found in this repo',
  no_access: 'Your GitHub account / the app has no access',
  load_failed: 'Could not load from GitHub — it retries on the next refresh',
}
