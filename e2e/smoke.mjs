/**
 * E2E smoke suite — real browser, real Jira data, individual mode.
 *
 *   npm run test:e2e
 *
 * Starts its own Vite dev server (Firebase forced OFF so no login is needed),
 * drives headless Chrome through every page and the key interactions, and
 * exits non-zero if anything fails. Requires Google Chrome; override the
 * binary with CHROME_PATH. Needs a valid JIRA_* config in .env.
 */
import { spawn } from 'node:child_process'
import puppeteer from 'puppeteer-core'

const PORT = 5199
const BASE = `http://localhost:${PORT}`
const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

let failures = 0
const ok = (name, cond) => {
  console.log(`${cond ? '  ✓' : '✗ FAIL'}  ${name}`)
  if (!cond) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- boot vite (individual mode) ----
const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
  env: { ...process.env, VITE_FIREBASE_API_KEY: 'REPLACE-disabled' },
  stdio: 'ignore',
  cwd: new URL('..', import.meta.url).pathname,
})
process.on('exit', () => vite.kill())
for (let i = 0; i < 40; i++) {
  try {
    await fetch(BASE)
    break
  } catch {
    await sleep(500)
  }
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 900 })
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))

try {
  // ---- dashboard ----
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' })
  await page
    .waitForFunction(() => document.body.textContent.includes('Team tasks'), { timeout: 90000 })
    .catch(async () => {
      console.log('  [debug] body:', (await page.evaluate(() => document.body.textContent)).slice(0, 200))
      throw new Error('dashboard data never appeared')
    })
  ok('dashboard loads with data', true)
  const nav = await page.evaluate(() => [...document.querySelectorAll('nav button')].map((b) => b.textContent.trim()))
  ok('individual nav: no firebase pages', !nav.some((t) => /Team Board|PR Review|Inbox/.test(t)))

  // ---- my tasks / team task ----
  for (const path of ['/my-tasks', '/team-task']) {
    await page.goto(BASE + path, { waitUntil: 'networkidle0' })
    // data-dependent: an empty result set (e.g. no active tasks assigned to me) still passes
    await page.waitForFunction(
      () =>
        document.querySelectorAll('table tr').length > 2 ||
        document.body.textContent.includes('No issues match'),
      { timeout: 60000 },
    )
    ok(`${path} table renders`, true)
  }

  // spec chip + prompt popup (needs at least one matching subtask).
  // Data-dependent: chips only exist on SUBTASK rows (↳ parent line) — with no
  // active subtasks there is nothing to chip.
  const anySubtaskRows = await page.evaluate(() =>
    [...document.querySelectorAll('table tbody tr')].some((r) => r.textContent.includes('↳')),
  )
  let hasSpec = false
  if (!anySubtaskRows) {
    console.log('  [skip] spec chips — no active subtasks right now')
  } else {
    await page.waitForFunction(
      () => [...document.querySelectorAll('a')].some((a) => a.textContent.includes('Spec')),
      { timeout: 30000 },
    ).catch(() => {})
    hasSpec = await page.evaluate(() => [...document.querySelectorAll('a')].some((a) => a.textContent.includes('Spec')))
    // data-dependent: the active subtasks may legitimately have no matching
    // Confluence spec — only a chip APPEARING proves the pipeline; absence
    // proves nothing, so it skips instead of failing.
    if (hasSpec) ok('spec chips resolve', true)
    else console.log('  [skip] spec chips — no spec-linked subtasks right now')
  }
  if (hasSpec) {
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Prompt'))?.click())
    await sleep(400)
    ok('prompt popup opens with generated text', await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]')
      return !!dlg && dlg.textContent.includes('http') && !dlg.textContent.includes('{link}')
    }))
    await page.keyboard.press('Escape')
    await sleep(200)
  }

  // ---- delivery: summary, qa view, export button ----
  await page.evaluateOnNewDocument(() => localStorage.setItem('jiramage-default-release', ''))
  await page.goto(BASE + '/delivery', { waitUntil: 'networkidle0' })
  await sleep(800)
  // pick the first release from the dropdown if none is defaulted
  const hasRelease = await page.evaluate(() => !document.body.textContent.includes('Pick a Release'))
  if (!hasRelease) {
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Release'))?.click())
    await sleep(300)
    await page.evaluate(() => {
      const opts = [...document.querySelectorAll('button')].filter((b) => /\d/.test(b.textContent) && b.closest('[class*=absolute]'))
      opts[opts.length - 1]?.click()
    })
  }
  await page.waitForFunction(
    () => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Export .xlsx')),
    { timeout: 90000 },
  )
  ok('delivery rollup + export ready', true)
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'QA Info')?.click())
  await sleep(600)
  ok('QA view renders', await page.evaluate(() => document.body.textContent.includes('QA Total')))

  // ---- capacity planner (main mode) ----
  await page.goto(BASE + '/capacity', { waitUntil: 'networkidle0' })
  await page.waitForFunction(
    () => document.querySelector('table') || document.body.textContent.includes('No team configured'),
    { timeout: 90000 },
  )
  await sleep(1500)
  ok('capacity planner renders (strip + dock)', await page.evaluate(() => {
    const t = document.body.textContent
    // "Task / Capacity" is uppercased by CSS only — textContent keeps the source casing
    return !!document.querySelector('table') && t.includes('Unplanned') && t.includes('Task / Capacity')
  }))

  // lazy unassigned: NOT fetched at first load — the dock button fetches on demand
  ok('capacity: unassigned not loaded on first paint', await page.evaluate(
    () => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('load unassigned')),
  ))
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('load unassigned'))?.click())
  await page.waitForFunction(
    () => [...document.querySelectorAll('button')].some((b) => /unassigned \(\d+\)/.test(b.textContent)),
    { timeout: 60000 },
  )
  ok('capacity: button fetches unassigned on demand', true)

  // ---- subtask detail overlay (from team task) ----
  await page.goto(BASE + '/team-task', { waitUntil: 'networkidle0' })
  await sleep(1200)
  const hasDetailRow = await page.evaluate(() => !!document.querySelector('table tbody td button'))
  if (!hasDetailRow) {
    console.log('  [skip] issue detail overlay — no issue rows right now')
  } else {
    await page.evaluate(() => document.querySelector('table tbody td button').click())
    await page.waitForFunction(() => document.querySelector('[role="dialog"] h2'), { timeout: 60000 })
    ok('issue detail overlay opens with content', true)
    await page.keyboard.press('Escape')
    await sleep(300)
    ok('issue detail overlay closes on Esc', await page.evaluate(() => !document.querySelector('[role="dialog"]')))

    // reassign modal: quick-assign shortcuts render (READ-only — we never
    // click an assign action, so nothing is written to Jira)
    const hasAssign = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'assign')
      if (b) b.click()
      return !!b
    })
    if (!hasAssign) {
      console.log('  [skip] reassign shortcuts — no assign button right now')
    } else {
      await page.waitForFunction(
        () => /Assign to me|Reporter of this card/.test(document.body.textContent),
        { timeout: 30000 },
      )
      ok('reassign modal shows quick-assign shortcuts', true)
      await page.keyboard.press('Escape')
      await sleep(300)
    }
  }

  // ---- settings ----
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle0' })
  await sleep(400)
  const s = await page.evaluate(() => document.body.textContent)
  ok('settings zones render', s.includes('Fixed configuration') && s.includes('Dev Prompt'))
  ok('settings team config lists the movable fields',
    ['REFRESH_INTERVAL', 'JIRA_PROJECT', 'WORK_TIME', 'BURN_STATUSES'].every((k) => s.includes(k)))
  // individual mode keeps the FULL fixed-config reference (team mode trims it)
  ok('settings fixed sections render in full (individual mode)',
    ['Connection', 'Team members', 'Auto-refresh interval', 'Individual (no Firebase env)'].every((k) => s.includes(k)))

  // ---- routing guards ----
  await page.goto(BASE + '/inbox', { waitUntil: 'networkidle0' })
  await sleep(500)
  ok('hidden route redirects home', new URL(page.url()).pathname === '/')

  // ---- responsive: table scrolls sideways on phone ----
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.goto(BASE + '/team-task', { waitUntil: 'networkidle0' })
  // data-dependent: an empty result set still renders (and still must not overflow)
  await page.waitForFunction(
    () =>
      document.querySelectorAll('table tr').length > 2 ||
      document.body.textContent.includes('No issues match'),
    { timeout: 60000 },
  )
  const phoneEmpty = await page.evaluate(() => document.body.textContent.includes('No issues match'))
  ok('phone: no body-level horizontal overflow', await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth === 0,
  ))
  if (phoneEmpty) {
    console.log('  [skip] phone: task table scrolls sideways — no active team issues right now')
  } else ok('phone: task table scrolls sideways', await page.evaluate(() => {
    const el = document.querySelector('.overflow-x-auto')
    return !!el && el.scrollWidth > el.clientWidth
  }))

  ok('no page errors anywhere', pageErrors.length === 0)
  if (pageErrors.length) console.log('  errors:', pageErrors.slice(0, 5))
} finally {
  await browser.close()
  vite.kill()
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll smoke checks passed.')
process.exit(failures ? 1 : 0)
