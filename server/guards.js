// Shared request guards for the dev-server middleware (SSO + GitHub + the
// Jira proxy). Pure — unit-tested in guards.test.js.

// A browser request sent by ANOTHER site (or another localhost port). Modern
// browsers send Sec-Fetch-Site on every request; Origin covers the rest.
// Non-browser callers (node fetch in e2e, curl) send neither → allowed.
export function isCrossSite(req) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return true
  const o = req.headers.origin
  if (!o) return false
  try {
    return new URL(o).host !== req.headers.host
  } catch {
    return true
  }
}

// Only same-app relative paths may be a post-login destination: no
// "//evil.com", "/\evil.com", or "/<TAB>/evil.com" (browsers strip tabs and
// newlines, turning it into "//evil.com").
export function safeReturn(p, fallback) {
  if (typeof p !== 'string' || !/^\/(?![/\\])/.test(p) || /[\u0000-\u001f\u007f]/.test(p)) return fallback
  try {
    return new URL(p, 'http://x').origin === 'http://x' ? p : fallback
  } catch {
    return fallback
  }
}

// OAuth `state` bound to the browser that started the login: the callback
// must carry the same value in a short-lived HttpOnly cookie, so a callback
// link someone else sends you (their code + state) can't sign you in as them.
export const stateCookie = (name, state, path) =>
  `${name}=${state}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=600`
export const cookieValue = (req, name) =>
  new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]+)`).exec(req.headers.cookie || '')?.[1]
