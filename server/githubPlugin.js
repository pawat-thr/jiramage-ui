import crypto from 'node:crypto'
import { isCrossSite, safeReturn as safePath, stateCookie, cookieValue } from './guards.js'
import {
  parsePrUrl,
  prKey,
  isAllowedRepo,
  buildPrQuery,
  normalizePr,
  aliasErrors,
} from '../src/features/pr/github.js'

// "Connect GitHub" — a GitHub App's USER sign-in (OAuth web flow) as a Vite
// dev-server plugin, same shape as server/ssoPlugin.js (Atlassian). Each
// teammate connects their OWN GitHub account; every GitHub call then runs as
// that person, limited to what they can see AND what the app is allowed.
// PR Review ↔ GitHub, Level 1 (read-only): docs/PLAN-PR-GITHUB.md.
//
//   GET  /github/status    → { configured, configError, connected, login, avatarUrl, repos }
//   GET  /github/login     → redirect to github.com's "Authorize" screen (?return=/path)
//   GET  /github/callback  → code→token exchange, session cookie, back to ?return
//   POST /github/logout    → revoke the token on GitHub + drop the session
//   POST /github/files     → { url } → files changed + diffs of one PR (read-only)
//   POST /github/blob      → { url, sha } → one file's full text at the PR head
//   POST /github/prs       → { urls:[…] } → live PR data, READ-ONLY: the server
//                            builds the GraphQL itself (the browser can't send
//                            queries/mutations), repos checked vs GITHUB_REPOS
//
// Tokens NEVER reach the browser. Sessions are in-memory (dev server restart
// = click Connect again), keyed by their own HttpOnly cookie so the Atlassian
// SSO and password logins both work with it.

const GH = 'https://github.com'
const API = 'https://api.github.com'
const COOKIE = 'jm_gh'
const STATE_TTL = 10 * 60 * 1000
const MAX_URLS = 100 // per request — the browser batches bigger boards (githubApi.js)
const CHUNK = 20 // PRs per GraphQL request (well inside GitHub's node limits)
const PATCH_BUDGET = 2_000_000 // max diff characters sent to the browser per PR
const BLOB_MAX = 1_000_000 // "Show full file" limit (bytes)

const list = (v) =>
  String(v || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

// A GitHub App shows BOTH a numeric "App ID" and an "Iv…" "Client ID" — the
// OAuth flow needs the Client ID. Catch the mix-up with a readable message.
export function githubConfigError(clientId, clientSecret) {
  if (!clientId || !clientSecret) return null
  if (/^\d+$/.test(clientId))
    return 'GITHUB_CLIENT_ID looks like the numeric App ID — use the "Client ID" (starts with Iv) from the GitHub App page'
  return null
}

// only same-app relative paths may be a post-login destination (no //evil.com)
const safeReturn = (p) => safePath(p, '/pr-review')
const STATE_COOKIE = 'jm_gh_st'
const withParam = (path, k, v) => `${path}${path.includes('?') ? '&' : '?'}${k}=${encodeURIComponent(v)}`

export default function githubPlugin(env, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const clientId = (env.GITHUB_CLIENT_ID || '').trim()
  const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim()
  const repos = list(env.GITHUB_REPOS)
  const configured = Boolean(clientId && clientSecret)
  const configError = githubConfigError(clientId, clientSecret)

  const sessions = new Map() // gid -> { login, avatarUrl, accessToken, refreshToken, expiresAt }
  const pendingStates = new Map() // state -> { at, ret }

  const cookieGid = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`).exec(req.headers.cookie || '')?.[1]
  const sessionOf = (req) => sessions.get(cookieGid(req) || '')
  const json = (res, status, obj, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(JSON.stringify(obj))
  }
  const redirect = (res, to, headers = {}) => {
    res.writeHead(302, { Location: to, ...headers })
    res.end()
  }
  const readJson = (req) =>
    new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (c) => {
        size += c.length
        if (size > 64 * 1024) reject(new Error('body too large'))
        else chunks.push(c)
      })
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
        } catch {
          reject(new Error('invalid JSON body'))
        }
      })
      req.on('error', reject)
    })
  const callbackUrl = (req) => env.GITHUB_CALLBACK_URL || `http://${req.headers.host}/github/callback`
  // CSRF: state-changing POSTs must come from THIS app's own pages
  const sameOrigin = (req) => !isCrossSite(req)

  async function tokenRequest(params) {
    const r = await fetchImpl(`${GH}/login/oauth/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, ...params }),
    })
    const j = await r.json().catch(() => ({}))
    // GitHub answers 200 + { error } for a bad code / secret
    if (!r.ok || j.error || !j.access_token)
      throw new Error(j.error_description || j.error || `token exchange failed: HTTP ${r.status}`)
    return j
  }
  const applyTokens = (sess, t) => {
    sess.accessToken = t.access_token
    sess.refreshToken = t.refresh_token || sess.refreshToken || null
    // expiring user tokens (8h) — non-expiring ones have no expires_in
    sess.expiresAt = t.expires_in ? Date.now() + t.expires_in * 1000 : null
  }

  // GitHub ROTATES refresh tokens (single-use): concurrent callers share ONE
  // in-flight refresh, same as the Atlassian plugin.
  function refreshSession(sess) {
    if (!sess.refreshToken) return Promise.reject(new Error('token expired'))
    sess.refreshPromise ||= tokenRequest({ grant_type: 'refresh_token', refresh_token: sess.refreshToken })
      .then((t) => applyTokens(sess, t))
      .finally(() => {
        sess.refreshPromise = null
      })
    return sess.refreshPromise
  }

  // One authenticated GitHub call as the session user: proactive refresh of
  // an expiring token, one refresh-and-retry on 401. A dead sign-in throws
  // { expired: true } so routes can answer 401 not_connected.
  const expired = () => Object.assign(new Error('GitHub sign-in expired'), { expired: true })
  async function ghCall(sess, url, init = {}) {
    const refresh = () => refreshSession(sess).catch(() => Promise.reject(expired()))
    if (sess.expiresAt && sess.expiresAt - 60_000 < Date.now()) await refresh()
    const call = () =>
      fetchImpl(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${sess.accessToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'jiramage-ui',
          ...(init.headers || {}),
        },
      })
    let r = await call()
    if (r.status === 401) {
      await refresh()
      r = await call()
    }
    if (r.status === 401) throw expired()
    return r
  }

  async function graphql(sess, body) {
    const r = await ghCall(sess, `${API}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.message || `GitHub HTTP ${r.status}`)
    return j
  }

  // Files changed + per-file unified diff (REST; GitHub's own limit is 3000
  // files, 100 per page). Patches GitHub omits (binary / very large) stay
  // null; past PATCH_BUDGET total we drop further patches too so one giant
  // PR can't push megabytes into the browser.
  async function handleFiles(req, res) {
    const sess = sessionOf(req)
    if (!sess) return json(res, 401, { error: 'not_connected' })
    const { url } = await readJson(req)
    const ref = parsePrUrl(url)
    if (!ref) return json(res, 200, { ok: false, error: 'not_github' })
    if (!isAllowedRepo(ref, repos)) return json(res, 200, { ok: false, error: 'repo_not_allowed' })
    const files = []
    let budget = PATCH_BUDGET
    let omitted = 0
    try {
      for (let page = 1; page <= 30; page++) {
        const r = await ghCall(
          sess,
          `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.number}/files?per_page=100&page=${page}`,
        )
        if (r.status === 404) return json(res, 200, { ok: false, error: 'repo_not_visible' })
        if (r.status === 403) return json(res, 200, { ok: false, error: 'no_access' })
        const batch = await r.json().catch(() => null)
        if (!r.ok || !Array.isArray(batch)) throw new Error(batch?.message || `GitHub HTTP ${r.status}`)
        for (const f of batch) {
          let patch = typeof f.patch === 'string' ? f.patch : null
          if (patch && patch.length > budget) {
            patch = null
            omitted++
          } else if (patch) budget -= patch.length
          files.push({
            sha: f.sha || null, // blob of the file at the PR head → "Show full file"
            filename: f.filename,
            previousFilename: f.previous_filename || null,
            status: f.status, // added | removed | modified | renamed | copied | changed | unchanged
            additions: f.additions || 0,
            deletions: f.deletions || 0,
            patch,
          })
        }
        if (batch.length < 100) break
      }
    } catch (e) {
      if (e.expired) {
        sessions.delete(cookieGid(req) || '')
        return json(res, 401, { error: 'not_connected' })
      }
      throw e
    }
    return json(res, 200, { ok: true, files, omitted, capped: files.length >= 3000 })
  }

  async function handleCallback(req, res, url) {
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state') || ''
    // the state must ALSO match this browser's cookie (login CSRF guard)
    const st = cookieValue(req, STATE_COOKIE) === state ? pendingStates.get(state) : null
    pendingStates.delete(state)
    const ret = st?.ret || '/pr-review'
    if (url.searchParams.get('error'))
      return redirect(res, withParam(ret, 'github_error', url.searchParams.get('error_description') || 'authorization cancelled'))
    if (!code || !st || Date.now() - st.at > STATE_TTL)
      return redirect(res, withParam(ret, 'github_error', 'sign-in expired, try again'))
    try {
      const sess = {}
      applyTokens(sess, await tokenRequest({ code, redirect_uri: callbackUrl(req) }))
      const me = await fetchImpl(`${API}/user`, {
        headers: { Authorization: `Bearer ${sess.accessToken}`, 'User-Agent': 'jiramage-ui' },
      })
      if (!me.ok) throw new Error(`GitHub profile failed: HTTP ${me.status}`)
      const u = await me.json()
      sess.login = u.login
      sess.avatarUrl = u.avatar_url || ''
      // one session per browser: replace any previous one
      sessions.delete(cookieGid(req) || '')
      const gid = crypto.randomBytes(24).toString('hex')
      sessions.set(gid, sess)
      redirect(res, ret, {
        'Set-Cookie': `${COOKIE}=${gid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`,
      })
    } catch (e) {
      redirect(res, withParam(ret, 'github_error', String(e.message || e).slice(0, 180)))
    }
  }

  // One file's full text at the PR head (for "Show full file"), by blob sha.
  // Read-only GET; the PR link decides the repo (same allowlist), the sha must
  // look like a git object id; big or binary files are refused politely.
  async function handleBlob(req, res) {
    const sess = sessionOf(req)
    if (!sess) return json(res, 401, { error: 'not_connected' })
    const { url, sha } = await readJson(req)
    const ref = parsePrUrl(url)
    if (!ref) return json(res, 200, { ok: false, error: 'not_github' })
    if (!isAllowedRepo(ref, repos)) return json(res, 200, { ok: false, error: 'repo_not_allowed' })
    if (!/^[0-9a-f]{40}$/.test(sha || '')) return json(res, 400, { error: 'bad sha' })
    try {
      const r = await ghCall(
        sess,
        `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/git/blobs/${sha}`,
        { headers: { Accept: 'application/vnd.github.raw+json' } },
      )
      if (r.status === 404) return json(res, 200, { ok: false, error: 'repo_not_visible' })
      if (r.status === 403) return json(res, 200, { ok: false, error: 'no_access' })
      if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`)
      // known-too-big → answer before downloading it into memory
      if (Number(r.headers?.get?.('content-length')) > BLOB_MAX) {
        r.body?.cancel?.()
        return json(res, 200, { ok: false, error: 'too_large' })
      }
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length > BLOB_MAX) return json(res, 200, { ok: false, error: 'too_large' })
      if (buf.includes(0)) return json(res, 200, { ok: false, error: 'binary' })
      return json(res, 200, { ok: true, text: buf.toString('utf8') })
    } catch (e) {
      if (e.expired) {
        sessions.delete(cookieGid(req) || '')
        return json(res, 401, { error: 'not_connected' })
      }
      throw e
    }
  }

  async function handlePrs(req, res) {
    const sess = sessionOf(req)
    if (!sess) return json(res, 401, { error: 'not_connected' })
    const { urls } = await readJson(req)
    if (!Array.isArray(urls)) return json(res, 400, { error: 'urls must be an array' })
    if (urls.length > MAX_URLS) return json(res, 400, { error: `at most ${MAX_URLS} links per request` })
    const results = {}
    const wanted = new Map() // prKey -> ref (dedupe URL variants of one PR)
    const keyOfUrl = {}
    for (const url of urls) {
      const ref = parsePrUrl(url)
      if (!ref) results[url] = { ok: false, error: 'not_github' }
      else if (!isAllowedRepo(ref, repos)) results[url] = { ok: false, error: 'repo_not_allowed' }
      else {
        keyOfUrl[url] = prKey(ref)
        if (!wanted.has(prKey(ref))) wanted.set(prKey(ref), ref)
      }
    }
    const byKey = {}
    const refs = [...wanted.entries()]
    const chunks = []
    for (let i = 0; i < refs.length; i += CHUNK) chunks.push(refs.slice(i, i + CHUNK))
    // chunks in PARALLEL (100 PRs = 5 queries in one round trip, not five);
    // ghCall shares one in-flight token refresh, so this is safe
    let answers
    try {
      answers = await Promise.all(chunks.map((chunk) => graphql(sess, buildPrQuery(chunk.map(([, r]) => r)))))
    } catch (e) {
      if (e.expired) {
        sessions.delete(cookieGid(req) || '')
        return json(res, 401, { error: 'not_connected' })
      }
      throw e
    }
    chunks.forEach((chunk, c) => {
      const j = answers[c]
      const errs = aliasErrors(j.errors)
      chunk.forEach(([key], idx) => {
        const repo = j.data?.[`p${idx}`]
        const node = repo?.pullRequest
        byKey[key] = node
          ? { ok: true, pr: normalizePr(node) }
          : { ok: false, error: errs[`p${idx}`] || (repo ? 'not_found' : 'repo_not_visible') }
      })
    })
    for (const [url, key] of Object.entries(keyOfUrl)) results[url] = byKey[key]
    return json(res, 200, { results })
  }

  return {
    name: 'jiramage-github',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith('/github/')) return next()
        const url = new URL(req.url, `http://${req.headers.host}`)
        try {
          if (url.pathname === '/github/status') {
            const sess = configured ? sessionOf(req) : null
            return json(res, 200, {
              configured,
              configError,
              connected: Boolean(sess),
              login: sess?.login || null,
              avatarUrl: sess?.avatarUrl || null,
              repos,
            })
          }
          if (!configured) return json(res, 404, { error: 'GitHub is not configured (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)' })
          if (url.pathname === '/github/login') {
            const ret = safeReturn(url.searchParams.get('return'))
            if (configError) return redirect(res, withParam(ret, 'github_error', configError))
            for (const [k, v] of pendingStates) if (Date.now() - v.at > STATE_TTL) pendingStates.delete(k)
            const state = crypto.randomBytes(16).toString('hex')
            pendingStates.set(state, { at: Date.now(), ret })
            const q = new URLSearchParams({
              client_id: clientId,
              redirect_uri: callbackUrl(req),
              state,
              allow_signup: 'false',
            })
            return redirect(res, `${GH}/login/oauth/authorize?${q}`, {
              'Set-Cookie': stateCookie(STATE_COOKIE, state, '/github/callback'),
            })
          }
          if (url.pathname === '/github/callback') return await handleCallback(req, res, url)
          if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
          if (!sameOrigin(req)) return json(res, 403, { error: 'cross-origin request refused' })
          if (url.pathname === '/github/logout') {
            const gid = cookieGid(req) || ''
            const sess = sessions.get(gid)
            sessions.delete(gid)
            if (sess) {
              // best-effort revoke on GitHub, so a disconnected token is dead
              fetchImpl(`${API}/applications/${clientId}/token`, {
                method: 'DELETE',
                headers: {
                  Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
                  Accept: 'application/vnd.github+json',
                  'User-Agent': 'jiramage-ui',
                },
                body: JSON.stringify({ access_token: sess.accessToken }),
              }).catch(() => {})
            }
            return json(res, 200, {}, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0` })
          }
          if (url.pathname === '/github/prs') return await handlePrs(req, res)
          if (url.pathname === '/github/files') return await handleFiles(req, res)
          if (url.pathname === '/github/blob') return await handleBlob(req, res)
          return json(res, 404, { error: 'unknown GitHub route' })
        } catch (e) {
          return json(res, 500, { error: String(e.message || e).slice(0, 300) })
        }
      })
    },
  }
}
