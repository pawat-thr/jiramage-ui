// @vitest-environment node
import { isCrossSite, safeReturn, cookieValue } from './guards.js'

const req = (headers) => ({ headers: { host: 'localhost:5173', ...headers } })

describe('isCrossSite', () => {
  it('allows the app itself and non-browser callers', () => {
    expect(isCrossSite(req({}))).toBe(false)
    expect(isCrossSite(req({ 'sec-fetch-site': 'same-origin', origin: 'http://localhost:5173' }))).toBe(false)
    expect(isCrossSite(req({ 'sec-fetch-site': 'none' }))).toBe(false)
  })
  it('refuses other sites and other localhost ports', () => {
    expect(isCrossSite(req({ 'sec-fetch-site': 'cross-site' }))).toBe(true)
    expect(isCrossSite(req({ 'sec-fetch-site': 'same-site' }))).toBe(true)
    expect(isCrossSite(req({ origin: 'http://localhost:3000' }))).toBe(true)
    expect(isCrossSite(req({ origin: 'null' }))).toBe(true)
  })
})

describe('safeReturn', () => {
  it('keeps same-app paths', () => {
    expect(safeReturn('/pr-review/abc?x=1', '/')).toBe('/pr-review/abc?x=1')
  })
  it('refuses anything that could leave the app', () => {
    for (const p of ['//evil.com', '/\\evil.com', '/\t/evil.com', '/\n/evil.com', 'https://evil.com', 'evil', '', null])
      expect(safeReturn(p, '/home')).toBe('/home')
  })
})

describe('cookieValue', () => {
  it('reads one hex cookie among others', () => {
    expect(cookieValue({ headers: { cookie: 'a=1; jm_x=abc123; b=2' } }, 'jm_x')).toBe('abc123')
    expect(cookieValue({ headers: {} }, 'jm_x')).toBeUndefined()
  })
})
