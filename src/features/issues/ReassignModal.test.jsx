import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({
  people: { reporter: { accountId: 'rep-1', displayName: 'Chulalak U' }, assignee: { accountId: 'as-1', emailAddress: 'bank@x.co' } },
  assigns: [],
}))
vi.mock('../../services/jiraApi.js', () => ({
  searchUsers: vi.fn(async () => []),
  assignIssue: vi.fn(async (key, id) => api.assigns.push([key, id])),
  fetchIssuePeople: vi.fn(async () => ({ fields: api.people })),
  resolveAccountIds: vi.fn(async (emails) => Object.fromEntries(emails.map((e) => [e, 'me-9']))),
}))
vi.mock('../../services/firebase.js', () => ({ auth: null, db: null, firebaseEnabled: false }))

import ReassignModal from './ReassignModal.jsx'
import { CFG } from '../../config/appConfig.js'

const issue = { key: 'DX-1', fields: { summary: 'a card' } }

const open = (over = {}) => {
  const done = vi.fn()
  const error = vi.fn()
  render(<ReassignModal issue={issue} onClose={() => {}} onDone={done} onError={error} {...over} />)
  return { done, error }
}

beforeEach(() => {
  api.assigns.length = 0
  api.people = { reporter: { accountId: 'rep-1', displayName: 'Chulalak U' }, assignee: { accountId: 'as-1', emailAddress: 'bank@x.co' } }
})

describe('ReassignModal quick-assign shortcuts', () => {
  it('shows Assign to me, the reporter and Unassign once the card people load', async () => {
    open()
    expect(await screen.findByText('Assign to me')).toBeInTheDocument()
    expect(screen.getByText('Chulalak U')).toBeInTheDocument()
    expect(screen.getByText('Reporter of this card')).toBeInTheDocument()
    expect(screen.getByText('Unassign')).toBeInTheDocument()
  })

  it('No one unassigns (accountId null) and reports "unassigned"', async () => {
    const { done } = open()
    await userEvent.click(await screen.findByText('Unassign'))
    await waitFor(() => expect(api.assigns).toEqual([['DX-1', null]]))
    expect(done).toHaveBeenCalledWith('DX-1 unassigned')
  })

  it('Reporter assigns the reporter accountId', async () => {
    const { done } = open()
    await userEvent.click(await screen.findByText('Chulalak U'))
    await waitFor(() => expect(api.assigns).toEqual([['DX-1', 'rep-1']]))
    expect(done).toHaveBeenCalledWith('DX-1 reassigned to Chulalak U')
  })

  it('Me resolves my email to an accountId first', async () => {
    const { done } = open()
    await userEvent.click(await screen.findByText('Assign to me'))
    await waitFor(() => expect(api.assigns).toEqual([['DX-1', 'me-9']]))
    expect(done).toHaveBeenCalledWith('DX-1 reassigned to me')
  })

  it('hides Unassign when the card is already unassigned', async () => {
    api.people = { reporter: { accountId: 'rep-1', displayName: 'Chulalak U' }, assignee: null }
    open()
    await screen.findByText('Assign to me')
    expect(screen.queryByText('Unassign')).toBeNull()
    expect(screen.getByText('Chulalak U')).toBeInTheDocument()
  })

  it('hides Assign to me when I am already the assignee', async () => {
    api.people = { reporter: null, assignee: { accountId: 'as-1', emailAddress: CFG.email } }
    open()
    await screen.findByText('Unassign')
    expect(screen.queryByText('Assign to me')).toBeNull()
    expect(screen.queryByText('Reporter of this card')).toBeNull()
  })
})
