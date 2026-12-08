// Client side of "Connect GitHub" (server/githubPlugin.js owns every token).
// Read-only Level 1: status probe, connect/disconnect, live PR data.

const OFF = { configured: false, configError: null, connected: false, login: null, avatarUrl: null, repos: [] }

let statusPromise = null
export function githubStatus({ fresh = false } = {}) {
  if (fresh) statusPromise = null
  statusPromise ||= fetch('/github/status')
    .then((r) => {
      if (!r.ok) throw new Error(`status HTTP ${r.status}`)
      return r.json()
    })
    .then((j) => ({ ...OFF, ...j }))
    .catch(() => {
      // a dev-server blip must not be cached as "GitHub off" for the page's life
      statusPromise = null
      return OFF
    })
  return statusPromise
}

// Full-page redirect to GitHub's Authorize screen, then back to `returnPath`.
export const githubConnectUrl = (returnPath = '/pr-review') =>
  `/github/login?return=${encodeURIComponent(returnPath)}`

export async function githubDisconnect() {
  await fetch('/github/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  statusPromise = null
}

// urls → { [url]: { ok:true, pr } | { ok:false, error } }
// Throws an Error with code 'not_connected' when the GitHub session is gone
// (dev server restarted / token revoked) so the UI can offer Connect again.
// Big boards are sent in batches (the server takes BATCH links per request —
// it used to drop everything past 60 silently).
export const BATCH = 100
export async function fetchGithubPrs(urls) {
  const list = [...new Set((urls || []).filter(Boolean))]
  if (!list.length) return {}
  const parts = []
  for (let i = 0; i < list.length; i += BATCH) parts.push(fetchBatch(list.slice(i, i + BATCH)))
  return Object.assign({}, ...(await Promise.all(parts)))
}

async function fetchBatch(urls) {
  const r = await fetch('/github/prs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls }),
  })
  const j = await r.json().catch(() => ({}))
  if (r.status === 401) {
    statusPromise = null
    throw Object.assign(new Error('GitHub is not connected'), { code: 'not_connected' })
  }
  if (!r.ok) throw new Error(j.error || `GitHub HTTP ${r.status}`)
  return j.results || {}
}

// Files changed + diffs of ONE PR → { ok:true, files, omitted, capped } |
// { ok:false, error }. Same not_connected contract as fetchGithubPrs.
export async function fetchGithubFiles(url) {
  const r = await fetch('/github/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  const j = await r.json().catch(() => ({}))
  if (r.status === 401) {
    statusPromise = null
    throw Object.assign(new Error('GitHub is not connected'), { code: 'not_connected' })
  }
  if (!r.ok) throw new Error(j.error || `GitHub HTTP ${r.status}`)
  return j
}

// One file's full text at the PR head ("Show full file") →
// { ok:true, text } | { ok:false, error: 'too_large' | 'binary' | … }
export async function fetchGithubBlob(url, sha) {
  const r = await fetch('/github/blob', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, sha }),
  })
  const j = await r.json().catch(() => ({}))
  if (r.status === 401) {
    statusPromise = null
    throw Object.assign(new Error('GitHub is not connected'), { code: 'not_connected' })
  }
  if (!r.ok) throw new Error(j.error || `GitHub HTTP ${r.status}`)
  return j
}
