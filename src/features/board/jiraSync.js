// Team Board ← Jira sync: find the stories of a release that belong to the
// team and aren't on the board yet, and turn them into board tasks.
//
// Two ways to decide "belongs to the team" (the user picks one):
//   prefix — the story has a subtask whose name starts with SUBTASK_PREFIX_BE
//            (e.g. "[BE]"): the team has work on it
//   spec   — the story links a Confluence page in CONFLUENCE_SPEC_SPACE
//            (empty space = any Confluence page)
import { CFG } from '../../config/appConfig.js'
import { fetchStories, fetchSubtasksForParents, fetchPageSpaces } from '../../services/jiraApi.js'
import { linksForParents } from '../issues/useSpecLinks.js'
import { releaseNames } from '../story/releaseNames.js'
import { pageIdOf } from '../issues/specMatch.js'
import { uniqueSorted } from '../../utils/format.js'

export const SYNC_MODES = ['prefix', 'spec']

// Releases across the stories — same order as Delivery's Release filter.
export const releaseOptions = (stories) => uniqueSorted((stories || []).flatMap(releaseNames))

export const storiesInRelease = (stories, release) =>
  release ? (stories || []).filter((s) => releaseNames(s).includes(release)) : []

const keyOf = (k) => String(k || '').trim().toUpperCase()

// Story keys already on the board (a task referencing them) — case-insensitive.
export const boardKeys = (tasks) => new Set((tasks || []).filter((t) => t.refOn && t.refKey).map((t) => keyOf(t.refKey)))

// Parent keys having at least one subtask named with `prefix`.
export function keysWithPrefix(subtasks, prefix) {
  const p = String(prefix || '').trim().toLowerCase()
  const out = new Set()
  if (!p) return out
  for (const st of subtasks || []) {
    const parent = st.fields?.parent?.key
    if (parent && (st.fields?.summary || '').trim().toLowerCase().startsWith(p)) out.add(keyOf(parent))
  }
  return out
}

// Story keys linking a Confluence page in `space` (empty = any Confluence
// page). linksByKey: key -> [{url}]; spaceOf: pageId -> space key.
export function keysInSpace(linksByKey, spaceOf, space) {
  const want = String(space || '').trim().toLowerCase()
  const out = new Set()
  for (const [key, links] of Object.entries(linksByKey || {})) {
    for (const l of links || []) {
      if (!/\/wiki\//.test(l.url || '')) continue
      const id = pageIdOf(l.url)
      if (!id) continue
      if (!want || String(spaceOf[id] || '').toLowerCase() === want) {
        out.add(keyOf(key))
        break
      }
    }
  }
  return out
}

// The board task a synced story becomes. Owner = whoever ran the sync; label,
// env, users, dates and detail are left for the owner to fill in later.
export const taskFromStory = (story, { user, label = '', env = '1', release = '' }) => ({
  refOn: true,
  refKey: story.key,
  refSummary: story.fields?.summary || '',
  name: '',
  users: [],
  label,
  env,
  sprintStart: '',
  targetDate: '',
  detail: '',
  authorEmail: user.email,
  authorName: user.name || '',
  source: 'jira-sync',
  syncedRelease: release,
})

// The mode's config value (read at call time — team config overlay).
export const modeValue = (mode) => (mode === 'prefix' ? CFG.subtaskPrefixBe : CFG.specSpace) || ''

export const loadSyncStories = () => fetchStories()

// Classify a release's stories for the chosen mode:
//   { add: [story], onBoard: [story], other: number }
// add = matches the mode AND isn't on the board (what the sync would create).
export async function findCandidates({ stories, release, mode, tasks, onProgress = () => {} }) {
  const inRel = storiesInRelease(stories, release)
  const keys = inRel.map((s) => s.key)
  let match = new Set()
  if (keys.length && mode === 'prefix') {
    onProgress('Reading subtasks…')
    match = keysWithPrefix(await fetchSubtasksForParents(keys), modeValue('prefix'))
  } else if (keys.length && mode === 'spec') {
    onProgress('Reading spec links…')
    const linksByKey = await linksForParents(keys)
    const ids = [...new Set(Object.values(linksByKey).flat().filter((l) => /\/wiki\//.test(l.url || '')).map((l) => pageIdOf(l.url)).filter(Boolean))]
    const space = modeValue('spec')
    // spaces are only needed when a space is configured
    let spaceOf = {}
    if (space && ids.length) {
      onProgress(`Checking ${ids.length} Confluence page${ids.length === 1 ? '' : 's'}…`)
      spaceOf = await fetchPageSpaces(ids)
    }
    match = keysInSpace(linksByKey, spaceOf, space)
  }
  const onBoardKeys = boardKeys(tasks)
  const add = []
  const onBoard = []
  for (const s of inRel) {
    if (!match.has(keyOf(s.key))) continue
    if (onBoardKeys.has(keyOf(s.key))) onBoard.push(s)
    else add.push(s)
  }
  return { add, onBoard, other: inRel.length - add.length - onBoard.length, total: inRel.length }
}
