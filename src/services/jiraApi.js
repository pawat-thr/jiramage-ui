import { CFG, teamMembers } from '../config/appConfig.js'

// Jira's error JSON → the human part ({"errorMessages":["Issue does not
// exist…"],"errors":{"summary":"…"}} → "Issue does not exist…; …").
// Keeps the "HTTP <status>: " prefix callers match on.
export function jiraErrorText(text) {
  try {
    const j = JSON.parse(text)
    const parts = [...(j.errorMessages || []), ...Object.values(j.errors || {})].filter((s) => typeof s === 'string')
    if (parts.length) return parts.join('; ').slice(0, 300)
    if (typeof j.error === 'string') return j.error.slice(0, 300)
  } catch {
    // not JSON (HTML error page, plain text)
  }
  return String(text || '').slice(0, 300)
}

// All requests go through the Vite dev-server proxy at /jira, which injects
// the Basic-auth header from .env — the token never reaches the browser.
async function jira(path, { method = 'GET', body } = {}) {
  const res = await fetch('/jira' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${jiraErrorText(await res.text())}`)
  if (res.status === 204) return null
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

// Paginated search over /rest/api/3/search/jql — fetches ALL pages.
async function searchAll(jql, fields) {
  const all = []
  let nextPageToken
  for (;;) {
    const payload = { jql, maxResults: 100, fields }
    if (nextPageToken) payload.nextPageToken = nextPageToken
    const result = await jira('/rest/api/3/search/jql', { method: 'POST', body: payload })
    all.push(...(result.issues || []))
    if (!result.nextPageToken || !(result.issues || []).length) break
    nextPageToken = result.nextPageToken
  }
  return all
}

const quote = (arr) => arr.map((s) => `"${s}"`).join(',')

// Chunked JQL lookups, at most 4 in flight (results keep chunk order) —
// sequential chunks made a big release's Delivery load N round trips long.
async function chunkedSearch(keys, size, jqlOf, fields) {
  const chunks = []
  for (let i = 0; i < keys.length; i += size) chunks.push(keys.slice(i, i + size))
  const out = new Array(chunks.length)
  let next = 0
  const worker = async () => {
    while (next < chunks.length) {
      const i = next++
      out[i] = await searchAll(jqlOf(chunks[i]), fields)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker))
  return out.flat()
}

function projectFilter() {
  if (!CFG.projects.length) return ''
  return `project in (${quote(CFG.projects)}) AND `
}

export function fetchMyIssues() {
  return searchAll(
    projectFilter() + 'assignee = currentUser() ORDER BY key DESC',
    ['summary', 'status', 'priority', 'assignee', 'issuetype', 'parent', 'updated', CFG.pointField],
  )
}

// Story-type cards across the configured projects, including the Release field.
export function fetchStories() {
  return searchAll(
    projectFilter() + 'issuetype = Story ORDER BY key DESC',
    ['summary', 'status', 'assignee', 'priority', 'issuetype', CFG.releaseField],
  )
}

// Release field for SPECIFIC stories only (`key in (…)`), chunked and fetched
// in parallel. The Capacity Planner needs releases just for the parent
// stories of its plannable subtasks — fetching ALL stories (thousands, ~20
// sequential pages) made its first load take seconds.
export async function fetchStoriesByKeys(keys) {
  const unique = [...new Set(keys)].filter(Boolean)
  if (!unique.length) return []
  const chunks = []
  for (let i = 0; i < unique.length; i += 100) chunks.push(unique.slice(i, i + 100))
  const pages = await Promise.all(
    chunks.map((c) => searchAll(`key in (${quote(c)})`, [CFG.releaseField])),
  )
  return pages.flat()
}

export function fetchTeamIssues() {
  const emails = teamMembers()
  const jql =
    projectFilter() +
    `assignee in (${quote(emails)}) AND created >= "${CFG.teamFrom}" ORDER BY key DESC`
  return searchAll(jql, ['summary', 'status', 'priority', 'assignee', 'issuetype', 'parent', 'updated', CFG.pointField])
}

// Full detail for one issue: description, people, dates, labels, subtasks, comments.
export function fetchIssueDetail(key) {
  const fields = [
    'summary',
    'description',
    'status',
    'priority',
    'assignee',
    'reporter',
    'created',
    'updated',
    'labels',
    'issuetype',
    'subtasks',
    'parent',
    'comment',
    'attachment',
    'project',
    CFG.releaseField,
    CFG.pointField,
  ].join(',')
  return jira(`/rest/api/3/issue/${key}?fields=${fields}`)
}

// Quick story search for picking a ref card: exact key match first, then a
// small summary-text search (single page, max 8).
export async function searchStoriesByText(q) {
  const query = q.trim()
  const results = []
  if (/^[A-Za-z]+-\d+$/.test(query)) {
    try {
      const iss = await jira(
        `/rest/api/3/issue/${query.toUpperCase()}?fields=summary,status,issuetype`,
      )
      results.push(iss)
    } catch {
      // not a real key — fall through to text search
    }
  }
  const esc = query.replace(/["\\]/g, '')
  try {
    const r = await jira('/rest/api/3/search/jql', {
      method: 'POST',
      body: {
        jql: projectFilter() + `issuetype = Story AND summary ~ "${esc}*" ORDER BY key DESC`,
        maxResults: 8,
        fields: ['summary', 'status'],
      },
    })
    for (const iss of r.issues || []) {
      if (!results.find((x) => x.key === iss.key)) results.push(iss)
    }
  } catch {
    // ignore text-search failure; key result (if any) still returned
  }
  return results
}

// Subtasks of one issue, with assignee (the parent's `subtasks` field omits it).
export function fetchSubtasks(parentKey) {
  return searchAll(`parent = ${parentKey} ORDER BY key ASC`, ['summary', 'status', 'assignee'])
}

// Subtasks for MANY parents at once (Delivery Tracking) — chunked JQL queries.
export function fetchSubtasksForParents(parentKeys) {
  return chunkedSearch(parentKeys, 50, (c) => `parent in (${c.join(',')})`, ['summary', 'status', 'parent', CFG.pointField])
}

export function searchUsers(query) {
  return jira(`/rest/api/3/user/search?query=${encodeURIComponent(query)}&maxResults=10`)
}

// Reporter + current assignee of ONE issue — the Reassign modal's quick
// buttons need them, and list rows don't carry the reporter.
export function fetchIssuePeople(issueKey) {
  return jira(`/rest/api/3/issue/${issueKey}?fields=reporter,assignee`)
}

// accountId null = unassign (Jira's own convention for the assignee PUT).
export function assignIssue(issueKey, accountId) {
  return jira(`/rest/api/3/issue/${issueKey}/assignee`, {
    method: 'PUT',
    body: { accountId },
  })
}

// One paragraph's inline nodes: plain text, with known @names becoming REAL
// ADF mention nodes (Jira then notifies the mentioned user).
// `mentions`: { lowercaseName: { id: <accountId> } }
// THE mention token — shared by the autocomplete (mentions.jsx), the
// composer's resolver (StoryDetail) and the ADF builder below, so all three
// always tokenize identically.
export const MENTION_RE = /@([a-z0-9][a-z0-9._-]*)/gi

// A Jira user's @token: the email username when Jira exposes the email
// (profile privacy can hide it), else the display name squashed into the
// MENTION_RE alphabet ("Somchai P." → "somchai.p").
export const jiraMentionToken = (u) =>
  String(u.emailAddress ? u.emailAddress.split('@')[0] : u.displayName || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[._-]+$/, '')

const lineNodes = (line, mentions) => {
  if (!line) return []
  const out = []
  let last = 0
  for (const m of line.matchAll(MENTION_RE)) {
    const hit = mentions[m[1].toLowerCase()]
    if (!hit?.id) continue
    if (m.index > last) out.push({ type: 'text', text: line.slice(last, m.index) })
    out.push({ type: 'mention', attrs: { id: hit.id, text: '@' + m[1] } })
    last = m.index + m[0].length
  }
  if (last < line.length) out.push({ type: 'text', text: line.slice(last) })
  return out
}

// Plain text -> ADF (paragraphs split on newlines) for comment posts.
export const textToAdf = (text, mentions = {}) => ({
  type: 'doc',
  version: 1,
  content: String(text)
    .split('\n')
    .map((line) => ({ type: 'paragraph', content: lineNodes(line, mentions) })),
})

// Comment body: text (+mentions) followed by one media block per uploaded
// image — `type: 'external'` + the attachment's content URL, with `alt` set
// to the filename so OUR renderer (AdfContent) matches it to the attachment
// list and streams it through the proxy.
export const commentAdf = (text, mentions = {}, images = []) => {
  const doc = textToAdf(text, mentions)
  for (const img of images) {
    doc.content.push({
      type: 'mediaSingle',
      attrs: { layout: 'center' },
      content: [{ type: 'media', attrs: { type: 'external', url: img.url, alt: img.filename } }],
    })
  }
  return doc
}

// Comment on ANY issue type. Writes act as the API-token user (JIRA_EMAIL) —
// same identity as every other write through the proxy.
export function addComment(issueKey, text, { mentions = {}, images = [] } = {}) {
  return jira(`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    body: { body: commentAdf(text, mentions, images) },
  })
}

// Attach files to an issue (multipart — the one call that isn't JSON).
// Returns the created attachment metadata [{ id, filename, content, mimeType }].
export async function uploadAttachments(issueKey, files) {
  const form = new FormData()
  for (const f of files) form.append('file', f, f.name)
  const res = await fetch(`/jira/rest/api/3/issue/${issueKey}/attachments`, {
    method: 'POST',
    headers: { 'X-Atlassian-Token': 'no-check' },
    body: form,
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

// Set the story-point estimate (subtask editing in the detail view).
export function setPoints(issueKey, points) {
  return jira(`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    body: { fields: { [CFG.pointField]: points === '' || points == null ? null : Number(points) } },
  })
}

export async function fetchTransitions(issueKey) {
  const result = await jira(`/rest/api/3/issue/${issueKey}/transitions`)
  return result.transitions || []
}

export function doTransition(issueKey, transitionId) {
  return jira(`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    body: { transition: { id: transitionId } },
  })
}

export const browseUrl = (key) => `${CFG.jiraUrl}/browse/${key}`

// Remote links on an issue (e.g. Confluence pages "mentioned on" the story).
export function fetchRemoteLinks(key) {
  return jira(`/rest/api/3/issue/${key}/remotelink`)
}

// Bulk-fetch descriptions for a set of issue keys (for spec-link extraction).
export function fetchDescriptionsForKeys(keys) {
  return chunkedSearch(keys, 50, (c) => `key in (${quote(c)})`, ['description'])
}

// ---- Subtask Gen (beta) ----

// Confluence space key per page id (same Atlassian host + token via the proxy).
const spaceCache = new Map()
export async function fetchPageSpaces(pageIds) {
  const missing = pageIds.filter((id) => !spaceCache.has(id))
  for (let i = 0; i < missing.length; i += 5) {
    await Promise.all(
      missing.slice(i, i + 5).map(async (id) => {
        try {
          const c = await jira(`/wiki/rest/api/content/${id}?expand=space`)
          spaceCache.set(id, c.space?.key || '')
        } catch (e) {
          // page gone/no access → "no space" for good; anything else (429,
          // network, 5xx) stays uncached so the next look retries
          if (/^HTTP (403|404)\b/.test(e.message)) spaceCache.set(id, '')
        }
      }),
    )
  }
  return Object.fromEntries(pageIds.map((id) => [id, spaceCache.get(id) || '']))
}

// The project's sub-task issue type (needed to create subtasks).
export async function fetchSubtaskType(projectKey) {
  const p = await jira(`/rest/api/3/project/${projectKey}`)
  return (p.issueTypes || []).find((t) => t.subtask) || null
}

// Team emails → Jira accountIds (cached), for assigning generated subtasks.
const accountCache = new Map()
export async function resolveAccountIds(emails) {
  const missing = emails.filter((e) => !accountCache.has(e))
  for (let i = 0; i < missing.length; i += 5) {
    await Promise.all(
      missing.slice(i, i + 5).map(async (email) => {
        try {
          const users = await jira(`/rest/api/3/user/search?query=${encodeURIComponent(email)}`)
          accountCache.set(email, users?.[0]?.accountId || null)
        } catch {
          // transient failure: NOT cached — otherwise generated subtasks stay
          // unassigned until a reload
        }
      }),
    )
  }
  return Object.fromEntries(emails.map((e) => [e, accountCache.get(e) || null]))
}

// Bulk-create subtasks under a story. rows: [{ summary, assigneeId?, points? }]
export function createSubtasks({ parentKey, projectKey, typeId, rows }) {
  return jira('/rest/api/3/issue/bulk', {
    method: 'POST',
    body: {
      issueUpdates: rows.map((r) => ({
        fields: {
          project: { key: projectKey },
          parent: { key: parentKey },
          issuetype: { id: typeId },
          summary: r.summary,
          ...(r.assigneeId ? { assignee: { id: r.assigneeId } } : {}),
          ...(r.points != null && r.points !== '' ? { [CFG.pointField]: Number(r.points) } : {}),
        },
      })),
    },
  })
}

// Full changelog of one issue (paginated).
export async function fetchChangelog(key) {
  const all = []
  let startAt = 0
  for (;;) {
    const page = await jira(`/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=100`)
    all.push(...(page.values || []))
    if (page.isLast || !(page.values || []).length) break
    startAt += page.values.length
  }
  return all
}

// Grooming flow: subtasks are often created WITHOUT an assignee (SA grooms
// first, the team assigns by effort after) — assignee-filtered fetches never
// see them. This pulls the recent unassigned issues so the Capacity Planner
// can show them for assign-by-effort.
// Unassigned PLANNABLE work for the Capacity Planner: subtasks only (the
// planner plans nothing else — stories/tasks are dropped by its mapper) and
// not yet done (the dock hides done anyway). The unfiltered version matched
// every unassigned issue since teamFrom (~14 pages) for nothing.
export function fetchUnassignedIssues() {
  const jql =
    projectFilter() +
    `assignee is EMPTY AND issuetype in subtaskIssueTypes() AND statusCategory != Done` +
    ` AND created >= "${CFG.teamFrom}" ORDER BY key DESC`
  return searchAll(jql, ['summary', 'status', 'priority', 'assignee', 'issuetype', 'parent', 'updated', CFG.pointField])
}

