// @vitest-environment node
import { Readable } from 'node:stream'
import githubPlugin, { githubConfigError } from './githubPlugin.js'

const ENV = {
  GITHUB_CLIENT_ID: 'Iv23liTEST',
  GITHUB_CLIENT_SECRET: 'shh',
  GITHUB_REPOS: 'Org/Allowed, org/second',
}

// Drive the plugin's middleware with fake req/res — no real server, and a
// mocked fetch so NOTHING reaches github.com.
function setup(env = ENV, routes = {}) {
  const calls = []
  const fetchImpl = vi.fn(async (url, init = {}) => {
    calls.push({ url, init })
    const key = Object.keys(routes).find((k) => url.startsWith(k))
    const h = key && routes[key]
    const out = typeof h === 'function' ? h(url, init, calls) : h
    if (!out) throw new Error(`unexpected fetch ${url}`)
    return { ok: (out.status || 200) < 400, status: out.status || 200, json: async () => out.body }
  })
  let handler
  githubPlugin(env, { fetchImpl }).configureServer({ middlewares: { use: (fn) => (handler = fn) } })
  const call = (method, url, { body, cookie, origin } = {}) =>
    new Promise((resolve) => {
      const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
      Object.assign(req, {
        method,
        url,
        headers: { host: 'localhost:5173', ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
      })
      const res = {
        headers: {},
        writeHead(status, h = {}) {
          this.status = status
          Object.assign(this.headers, h)
        },
        end(data) {
          let json = null
          try {
            json = data ? JSON.parse(data) : null
          } catch {}
          resolve({ status: this.status, headers: this.headers, json })
        },
      }
      handler(req, res, () => resolve({ next: true }))
    })
  return { call, calls, fetchImpl }
}

const GH_ROUTES = (graphql) => ({
  'https://github.com/login/oauth/access_token': (url, init) => {
    const b = JSON.parse(init.body)
    if (b.grant_type === 'refresh_token') return { body: { access_token: 'tok2', refresh_token: 'ref2', expires_in: 28800 } }
    return b.code === 'good' ? { body: { access_token: 'tok1', refresh_token: 'ref1', expires_in: 28800 } } : { body: { error: 'bad_verification_code', error_description: 'The code is incorrect' } }
  },
  'https://api.github.com/user': { body: { login: 'bank', avatar_url: 'https://avatars/x' } },
  'https://api.github.com/graphql': graphql,
})

async function signIn(t) {
  const login = await t.call('GET', '/github/login?return=/pr-review/abc')
  const state = new URL(login.headers.Location).searchParams.get('state')
  const stCookie = login.headers['Set-Cookie'].split(';')[0]
  const cb = await t.call('GET', `/github/callback?code=good&state=${state}`, { cookie: stCookie })
  return { cb, cookie: cb.headers['Set-Cookie'].split(';')[0] }
}

describe('githubConfigError', () => {
  it('spots the numeric App ID pasted as the Client ID', () => {
    expect(githubConfigError('5914405', 'x')).toMatch(/App ID/)
    expect(githubConfigError('Iv23liABC', 'x')).toBeNull()
    expect(githubConfigError('', '')).toBeNull()
  })
})

describe('githubPlugin', () => {
  it('ignores non-GitHub routes', async () => {
    expect(await setup().call('GET', '/jira/rest/api/3/myself')).toEqual({ next: true })
  })

  it('status: not configured / configured but not connected — never leaks the secret', async () => {
    const off = await setup({}).call('GET', '/github/status')
    expect(off.json).toMatchObject({ configured: false, connected: false })
    const on = await setup().call('GET', '/github/status')
    expect(on.json).toEqual({ configured: true, configError: null, connected: false, login: null, avatarUrl: null, repos: ['org/allowed', 'org/second'] })
    expect(JSON.stringify(on.json)).not.toContain('shh')
  })

  it('login redirects to GitHub with client id, callback and a state', async () => {
    const r = await setup().call('GET', '/github/login?return=/pr-review')
    expect(r.status).toBe(302)
    const u = new URL(r.headers.Location)
    expect(u.origin + u.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(u.searchParams.get('client_id')).toBe('Iv23liTEST')
    expect(u.searchParams.get('redirect_uri')).toBe('http://localhost:5173/github/callback')
    expect(u.searchParams.get('state')).toMatch(/^[a-f0-9]{32}$/)
    expect(r.headers.Location).not.toContain('shh')
  })

  it('login with the App ID mix-up goes back with a readable error instead', async () => {
    const r = await setup({ ...ENV, GITHUB_CLIENT_ID: '5914405' }).call('GET', '/github/login?return=/pr-review')
    expect(r.headers.Location).toMatch(/^\/pr-review\?github_error=.*App%20ID/)
  })

  it('never redirects off-site after login (open-redirect guard)', async () => {
    const t = setup(ENV, GH_ROUTES())
    const login = await t.call('GET', '/github/login?return=//evil.com')
    const state = new URL(login.headers.Location).searchParams.get('state')
    const stCookie = login.headers['Set-Cookie'].split(';')[0]
    const cb = await t.call('GET', `/github/callback?code=good&state=${state}`, { cookie: stCookie })
    expect(cb.headers.Location).toBe('/pr-review')
  })

  it('callback: bad/unknown state is refused; good code makes a session', async () => {
    const t = setup(ENV, GH_ROUTES())
    const bad = await t.call('GET', '/github/callback?code=good&state=nope')
    expect(bad.headers.Location).toMatch(/github_error=/)
    expect(bad.headers['Set-Cookie']).toBeUndefined()

    const { cb, cookie } = await signIn(t)
    expect(cb.headers.Location).toBe('/pr-review/abc')
    expect(cb.headers['Set-Cookie']).toMatch(/^jm_gh=[a-f0-9]+; Path=\/; HttpOnly; SameSite=Lax/)
    const st = await t.call('GET', '/github/status', { cookie })
    expect(st.json).toMatchObject({ connected: true, login: 'bank', avatarUrl: 'https://avatars/x' })
    expect(JSON.stringify(st.json)).not.toContain('tok1')
  })

  it('callback: a valid state from ANOTHER browser (no matching cookie) is refused', async () => {
    const t = setup(ENV, GH_ROUTES())
    const login = await t.call('GET', '/github/login?return=/pr-review')
    expect(login.headers['Set-Cookie']).toMatch(/^jm_gh_st=[a-f0-9]{32}; Path=\/github\/callback; HttpOnly/)
    const state = new URL(login.headers.Location).searchParams.get('state')
    const cb = await t.call('GET', `/github/callback?code=good&state=${state}`) // no cookie
    expect(cb.headers.Location).toMatch(/github_error=/)
    expect(cb.headers['Set-Cookie']).toBeUndefined()
  })

  it('never redirects off-site via a tab/newline trick', async () => {
    const t = setup(ENV, GH_ROUTES())
    const login = await t.call('GET', '/github/login?return=%2F%09%2Fevil.com')
    const state = new URL(login.headers.Location).searchParams.get('state')
    const cb = await t.call('GET', `/github/callback?code=good&state=${state}`, { cookie: login.headers['Set-Cookie'].split(';')[0] })
    expect(cb.headers.Location).toBe('/pr-review')
  })

  it('callback: GitHub rejecting the code → error back to the app, no session', async () => {
    const t = setup(ENV, GH_ROUTES())
    const login = await t.call('GET', '/github/login')
    const state = new URL(login.headers.Location).searchParams.get('state')
    const stCookie = login.headers['Set-Cookie'].split(';')[0]
    const cb = await t.call('GET', `/github/callback?code=bad&state=${state}`, { cookie: stCookie })
    expect(cb.headers.Location).toMatch(/^\/pr-review\?github_error=The%20code%20is%20incorrect/)
  })

  it('prs: 401 without a GitHub session', async () => {
    const r = await setup().call('POST', '/github/prs', { body: { urls: ['https://github.com/org/allowed/pull/1'] } })
    expect(r).toMatchObject({ status: 401, json: { error: 'not_connected' } })
  })

  it('prs: refuses an over-sized batch loudly instead of dropping links', async () => {
    const t = setup(ENV, GH_ROUTES())
    const { cookie } = await signIn(t)
    const many = Array.from({ length: 101 }, (_, i) => `https://github.com/org/allowed/pull/${i + 1}`)
    const r = await t.call('POST', '/github/prs', { cookie, body: { urls: many } })
    expect(r.status).toBe(400)
  })

  it('prs: refuses cross-origin posts (CSRF)', async () => {
    const t = setup(ENV, GH_ROUTES())
    const { cookie } = await signIn(t)
    const r = await t.call('POST', '/github/prs', { cookie, origin: 'https://evil.example', body: { urls: [] } })
    expect(r.status).toBe(403)
  })

  it('prs: allowlist, dedupe, one GraphQL call with the USER token, per-PR results', async () => {
    const graphql = vi.fn((url, init) => {
      const { query, variables } = JSON.parse(init.body)
      expect(init.headers.Authorization).toBe('Bearer tok1')
      expect(query).not.toMatch(/mutation/)
      expect(variables).toEqual({ o0: 'Org', r0: 'Allowed', n0: 1, o1: 'org', r1: 'second', n1: 2 })
      return {
        body: {
          data: {
            p0: { pullRequest: { title: 'Fix', state: 'MERGED', merged: true, additions: 1, deletions: 2, changedFiles: 1 } },
            p1: null,
          },
          errors: [{ path: ['p1'], type: 'NOT_FOUND' }],
        },
      }
    })
    const t = setup(ENV, GH_ROUTES(graphql))
    const { cookie } = await signIn(t)
    const urls = [
      'https://github.com/Org/Allowed/pull/1',
      'https://github.com/org/allowed/pull/1/files', // same PR
      'https://github.com/org/second/pull/2',
      'https://github.com/org/secret/pull/3', // not in GITHUB_REPOS
      'https://example.com/x',
    ]
    const r = await t.call('POST', '/github/prs', { cookie, body: { urls } })
    expect(r.status).toBe(200)
    expect(graphql).toHaveBeenCalledTimes(1)
    const res = r.json.results
    expect(res[urls[0]]).toMatchObject({ ok: true, pr: { title: 'Fix', state: 'merged' } })
    expect(res[urls[1]]).toEqual(res[urls[0]])
    expect(res[urls[2]]).toEqual({ ok: false, error: 'repo_not_visible' }) // private repo, app not installed
    expect(res[urls[3]]).toEqual({ ok: false, error: 'repo_not_allowed' })
    expect(res[urls[4]]).toEqual({ ok: false, error: 'not_github' })
  })

  it('prs: an expired access token is refreshed once and the call retried', async () => {
    let n = 0
    const graphql = (url, init) => {
      n++
      if (init.headers.Authorization === 'Bearer tok1') return { status: 401, body: { message: 'Bad credentials' } }
      return { body: { data: { p0: { pullRequest: { title: 'T', state: 'OPEN' } } } } }
    }
    const t = setup(ENV, GH_ROUTES(graphql))
    const { cookie } = await signIn(t)
    const r = await t.call('POST', '/github/prs', { cookie, body: { urls: ['https://github.com/org/allowed/pull/5'] } })
    expect(r.json.results['https://github.com/org/allowed/pull/5']).toMatchObject({ ok: true, pr: { title: 'T' } })
    expect(n).toBe(2)
    const refresh = t.calls.filter((c) => c.url.includes('access_token') && JSON.parse(c.init.body).grant_type === 'refresh_token')
    expect(refresh).toHaveLength(1)
  })

  it('files: needs a session, checks the allowlist, pages through GitHub as the user', async () => {
    expect((await setup().call('POST', '/github/files', { body: { url: 'https://github.com/org/allowed/pull/1' } })).status).toBe(401)
    const page = (n, from) => Array.from({ length: n }, (_, i) => ({ filename: `f${from + i}.js`, status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n-a\n+b' }))
    const t = setup(ENV, {
      ...GH_ROUTES(),
      'https://api.github.com/repos/org/allowed/pulls/9/files': (url, init) => {
        expect(init.headers.Authorization).toBe('Bearer tok1')
        expect(init.method).toBeUndefined() // GET only
        const p = Number(new URL(url).searchParams.get('page'))
        return { body: p === 1 ? page(100, 0) : page(3, 100) }
      },
    })
    const { cookie } = await signIn(t)
    const bad = await t.call('POST', '/github/files', { cookie, body: { url: 'https://github.com/org/secret/pull/1' } })
    expect(bad.json).toEqual({ ok: false, error: 'repo_not_allowed' })
    const r = await t.call('POST', '/github/files', { cookie, body: { url: 'https://github.com/org/allowed/pull/9/files' } })
    expect(r.json.ok).toBe(true)
    expect(r.json.files).toHaveLength(103)
    expect(r.json.files[0]).toEqual({ sha: null, filename: 'f0.js', previousFilename: null, status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n-a\n+b' })
    expect(t.calls.filter((c) => c.url.includes('/files?'))).toHaveLength(2)
  })

  it('files: a private repo the app cannot see → repo_not_visible', async () => {
    const t = setup(ENV, { ...GH_ROUTES(), 'https://api.github.com/repos/': { status: 404, body: { message: 'Not Found' } } })
    const { cookie } = await signIn(t)
    const r = await t.call('POST', '/github/files', { cookie, body: { url: 'https://github.com/org/allowed/pull/1' } })
    expect(r.json).toEqual({ ok: false, error: 'repo_not_visible' })
  })

  it('blob: full file text by sha — read-only, allowlisted, big/binary refused', async () => {
    const SHA = 'a'.repeat(40)
    const raw = (body) => ({ ok: true, status: 200, arrayBuffer: async () => body })
    let body = new TextEncoder().encode('line 1\nline 2\n').buffer
    const t = setup(ENV, GH_ROUTES())
    const { cookie } = await signIn(t)
    t.fetchImpl.mockImplementation(async (url, init) => {
      expect(url).toBe(`https://api.github.com/repos/org/allowed/git/blobs/${SHA}`)
      expect(init.method).toBeUndefined()
      expect(init.headers.Accept).toBe('application/vnd.github.raw+json')
      return raw(body)
    })
    const call = (b) => t.call('POST', '/github/blob', { cookie, body: b })
    expect((await call({ url: 'https://github.com/org/allowed/pull/1', sha: SHA })).json).toEqual({ ok: true, text: 'line 1\nline 2\n' })
    expect((await call({ url: 'https://github.com/org/secret/pull/1', sha: SHA })).json).toEqual({ ok: false, error: 'repo_not_allowed' })
    expect((await call({ url: 'https://github.com/org/allowed/pull/1', sha: '../../x' })).status).toBe(400)
    body = new Uint8Array([104, 0, 105]).buffer
    expect((await call({ url: 'https://github.com/org/allowed/pull/1', sha: SHA })).json).toEqual({ ok: false, error: 'binary' })
    body = new Uint8Array(1_000_001).fill(97).buffer
    expect((await call({ url: 'https://github.com/org/allowed/pull/1', sha: SHA })).json).toEqual({ ok: false, error: 'too_large' })
    expect((await setup().call('POST', '/github/blob', { body: { url: 'x', sha: SHA } })).status).toBe(401)
  })

  it('logout drops the session, revokes on GitHub and clears the cookie', async () => {
    const t = setup(ENV, { ...GH_ROUTES(), 'https://api.github.com/applications/': { status: 204, body: null } })
    const { cookie } = await signIn(t)
    const out = await t.call('POST', '/github/logout', { cookie })
    expect(out.headers['Set-Cookie']).toMatch(/jm_gh=; .*Max-Age=0/)
    const revoke = t.calls.find((c) => c.url === 'https://api.github.com/applications/Iv23liTEST/token')
    expect(revoke.init.method).toBe('DELETE')
    expect(JSON.parse(revoke.init.body)).toEqual({ access_token: 'tok1' })
    expect((await t.call('GET', '/github/status', { cookie })).json.connected).toBe(false)
  })
})
