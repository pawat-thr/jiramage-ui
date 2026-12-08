import { fetchGithubPrs, BATCH } from './githubApi.js'

const urls = (n) => Array.from({ length: n }, (_, i) => `https://github.com/o/r/pull/${i + 1}`)

describe('fetchGithubPrs', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends a big board in batches and merges every answer (none dropped)', async () => {
    const fetchMock = vi.fn(async (_u, init) => {
      const { urls: sent } = JSON.parse(init.body)
      expect(sent.length).toBeLessThanOrEqual(BATCH)
      return { ok: true, status: 200, json: async () => ({ results: Object.fromEntries(sent.map((u) => [u, { ok: true }])) }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const all = urls(BATCH * 2 + 50)
    const res = await fetchGithubPrs([...all, all[0], '']) // dupes + blanks ignored
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(Object.keys(res)).toHaveLength(all.length)
  })

  it('no links → no request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchGithubPrs([])).toEqual({})
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a lost GitHub session surfaces as not_connected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: 'not_connected' }) })))
    await expect(fetchGithubPrs(urls(1))).rejects.toMatchObject({ code: 'not_connected' })
  })
})
