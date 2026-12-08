import { describe, it, expect } from 'vitest'
import { textToAdf, commentAdf, jiraMentionToken, MENTION_RE, jiraErrorText } from './jiraApi.js'

describe('jiraMentionToken (Jira-wide mention search)', () => {
  it('prefers the email username when Jira exposes the email', () => {
    expect(jiraMentionToken({ emailAddress: 'Peradone.C@orbitdigital.co.th', displayName: 'Peradone Chai' })).toBe('peradone.c')
  })

  it('falls back to a squashed display name when the email is privacy-hidden', () => {
    expect(jiraMentionToken({ displayName: 'Somchai P. (Golf)' })).toBe('somchai.p..golf')
    expect(jiraMentionToken({ displayName: 'Ploy' })).toBe('ploy')
  })

  it('always produces a token MENTION_RE can re-find in the comment text', () => {
    for (const u of [{ displayName: '  --Weird  Náme!! ' }, { emailAddress: 'a.b-c_d@x.co' }, { displayName: 'ชื่อไทย X' }]) {
      const t = jiraMentionToken(u)
      if (!t) continue // nothing usable (e.g. all non-latin) → candidate is dropped, not broken
      const m = [...`hi @${t} bye`.matchAll(MENTION_RE)]
      expect(m).toHaveLength(1)
      expect(m[0][1]).toBe(t)
    }
  })
})

describe('textToAdf (comment body builder)', () => {
  it('wraps plain text in a one-paragraph ADF doc', () => {
    expect(textToAdf('hello')).toEqual({
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }],
    })
  })

  it('splits newlines into paragraphs, blank lines stay empty', () => {
    const doc = textToAdf('line one\n\nline two')
    expect(doc.content).toHaveLength(3)
    expect(doc.content[0].content[0].text).toBe('line one')
    expect(doc.content[1].content).toEqual([]) // empty paragraph, no empty text node (Jira rejects those)
    expect(doc.content[2].content[0].text).toBe('line two')
  })
})

describe('textToAdf with mentions', () => {
  it('known @names become real mention nodes; unknown stay text', () => {
    const doc = textToAdf('ping @somjit.r and @stranger', { 'somjit.r': { id: 'acc-123' } })
    const nodes = doc.content[0].content
    expect(nodes).toEqual([
      { type: 'text', text: 'ping ' },
      { type: 'mention', attrs: { id: 'acc-123', text: '@somjit.r' } },
      { type: 'text', text: ' and @stranger' },
    ])
  })

  it('mention at line start and case-insensitive match', () => {
    const doc = textToAdf('@Somjit.R hello', { 'somjit.r': { id: 'x' } })
    expect(doc.content[0].content[0]).toEqual({ type: 'mention', attrs: { id: 'x', text: '@Somjit.R' } })
  })
})

describe('commentAdf with images', () => {
  it('appends one external media block per image, alt = filename', () => {
    const doc = commentAdf('see below', {}, [{ filename: 'shot.png', url: 'https://x/att/1' }])
    expect(doc.content).toHaveLength(2)
    expect(doc.content[1]).toEqual({
      type: 'mediaSingle',
      attrs: { layout: 'center' },
      content: [{ type: 'media', attrs: { type: 'external', url: 'https://x/att/1', alt: 'shot.png' } }],
    })
  })
})

describe('jiraErrorText', () => {
  it('turns Jira error JSON into the readable message', () => {
    expect(jiraErrorText('{"errorMessages":["Issue does not exist or you do not have permission to see it."],"errors":{}}')).toBe(
      'Issue does not exist or you do not have permission to see it.',
    )
    expect(jiraErrorText('{"errorMessages":[],"errors":{"summary":"Summary is required"}}')).toBe('Summary is required')
  })
  it('falls back to the raw text (HTML pages, plain text), capped', () => {
    expect(jiraErrorText('<html>Bad gateway</html>')).toBe('<html>Bad gateway</html>')
    expect(jiraErrorText('x'.repeat(500))).toHaveLength(300)
  })
})
