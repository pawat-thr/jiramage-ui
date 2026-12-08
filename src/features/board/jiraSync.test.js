import { CFG } from '../../config/appConfig.js'

vi.mock('../../services/jiraApi.js', () => ({
  fetchStories: vi.fn(),
  fetchSubtasksForParents: vi.fn(),
  fetchPageSpaces: vi.fn(),
}))
vi.mock('../issues/useSpecLinks.js', () => ({ linksForParents: vi.fn() }))
import { fetchSubtasksForParents, fetchPageSpaces } from '../../services/jiraApi.js'
import { linksForParents } from '../issues/useSpecLinks.js'
import {
  releaseOptions,
  storiesInRelease,
  boardKeys,
  keysWithPrefix,
  keysInSpace,
  taskFromStory,
  findCandidates,
} from './jiraSync.js'

const REL = 'customfield_rel'
const orig = { releaseField: CFG.releaseField, subtaskPrefixBe: CFG.subtaskPrefixBe, specSpace: CFG.specSpace }
beforeEach(() => {
  Object.assign(CFG, { releaseField: REL, subtaskPrefixBe: '[BE]', specSpace: 'Merchant' })
  vi.clearAllMocks()
})
afterEach(() => Object.assign(CFG, orig))

const story = (key, release, summary = `Story ${key}`) => ({
  key,
  fields: { summary, status: { name: 'To Do' }, [REL]: release ? [{ value: release }] : null },
})
const sub = (parent, summary) => ({ key: `${parent}-s`, fields: { summary, parent: { key: parent } } })

describe('release helpers', () => {
  it('lists releases in Delivery order and filters stories by release', () => {
    const s = [story('A-1', 'R9'), story('A-2', 'R12'), story('A-3', 'R9'), story('A-4', null)]
    expect(releaseOptions(s)).toEqual(['R12', 'R9'])
    expect(storiesInRelease(s, 'R9').map((x) => x.key)).toEqual(['A-1', 'A-3'])
    expect(storiesInRelease(s, '')).toEqual([])
  })
})

describe('matching', () => {
  it('boardKeys: only Jira-linked tasks, case-insensitive', () => {
    expect([...boardKeys([{ refOn: true, refKey: 'dx-1' }, { refOn: false, name: 'x' }, { refOn: true, refKey: '' }])]).toEqual(['DX-1'])
  })

  it('keysWithPrefix: subtask name starts with the prefix (case-insensitive, trimmed)', () => {
    const subs = [sub('A-1', ' [be][MP] GRPC Foo'), sub('A-2', '[FE] Page'), sub('A-3', 'Fix [BE] later')]
    expect([...keysWithPrefix(subs, '[BE]')]).toEqual(['A-1'])
    expect([...keysWithPrefix(subs, '')]).toEqual([])
  })

  it('keysInSpace: a Confluence page in the space (or any page when no space)', () => {
    const links = {
      'A-1': [{ url: 'https://x/wiki/spaces/M/pages/11/Spec' }],
      'A-2': [{ url: 'https://x/wiki/pages/viewpage.action?pageId=22' }],
      'A-3': [{ url: 'https://github.com/o/r/pull/1' }],
    }
    const spaceOf = { 11: 'Merchant', 22: 'OTHER' }
    expect([...keysInSpace(links, spaceOf, 'merchant')]).toEqual(['A-1'])
    expect([...keysInSpace(links, {}, '')].sort()).toEqual(['A-1', 'A-2'])
  })

  it('taskFromStory: owner = the syncing user, the rest left to edit later', () => {
    const t = taskFromStory(story('A-1', 'R1', 'Refund API'), { user: { email: 'me@x.com', name: 'Me' }, label: 'Sprint 5', env: '2', release: 'R1' })
    expect(t).toEqual({
      refOn: true, refKey: 'A-1', refSummary: 'Refund API', name: '', users: [], label: 'Sprint 5', env: '2',
      sprintStart: '', targetDate: '', detail: '', authorEmail: 'me@x.com', authorName: 'Me',
      source: 'jira-sync', syncedRelease: 'R1',
    })
  })
})

describe('findCandidates', () => {
  const stories = [story('A-1', 'R1'), story('A-2', 'R1'), story('A-3', 'R1'), story('B-1', 'R2')]

  it('prefix mode: only the release, splits add / already on board / no match', async () => {
    fetchSubtasksForParents.mockResolvedValue([sub('A-1', '[BE] x'), sub('A-2', '[BE] y'), sub('A-3', '[QA] z')])
    const r = await findCandidates({ stories, release: 'R1', mode: 'prefix', tasks: [{ refOn: true, refKey: 'A-2' }] })
    expect(fetchSubtasksForParents).toHaveBeenCalledWith(['A-1', 'A-2', 'A-3'])
    expect(r.add.map((s) => s.key)).toEqual(['A-1'])
    expect(r.onBoard.map((s) => s.key)).toEqual(['A-2'])
    expect(r.other).toBe(1)
    expect(r.total).toBe(3)
  })

  it('spec mode: page spaces looked up once per page, then filtered by the space', async () => {
    linksForParents.mockResolvedValue({
      'A-1': [{ url: 'https://x/wiki/spaces/M/pages/11/a' }],
      'A-2': [{ url: 'https://x/wiki/spaces/O/pages/22/b' }, { url: 'https://x/wiki/pages/viewpage.action?pageId=11' }],
      'A-3': [],
    })
    fetchPageSpaces.mockResolvedValue({ 11: 'Merchant', 22: 'Other' })
    const r = await findCandidates({ stories, release: 'R1', mode: 'spec', tasks: [] })
    expect(fetchPageSpaces).toHaveBeenCalledWith(['11', '22'])
    expect(r.add.map((s) => s.key)).toEqual(['A-1', 'A-2'])
  })

  it('spec mode without a space: any Confluence page counts, no space lookups', async () => {
    CFG.specSpace = ''
    linksForParents.mockResolvedValue({ 'A-1': [{ url: 'https://x/wiki/spaces/M/pages/11/a' }] })
    const r = await findCandidates({ stories, release: 'R1', mode: 'spec', tasks: [] })
    expect(fetchPageSpaces).not.toHaveBeenCalled()
    expect(r.add.map((s) => s.key)).toEqual(['A-1'])
  })
})
