import { useEffect, useRef, useState } from 'react'
import PrStatusBadge from './PrStatusBadge.jsx'
import { PR_STATUSES, statusMeta, fmtTime } from './prConstants.js'
import { watchComments, addComment, setStatus } from '../../services/prApi.js'
import { sendNotifications } from '../../services/notificationsApi.js'
import { MentionTextarea, MentionText, extractMentionEmails } from './mentions.jsx'
import { emailUsername } from '../../utils/format.js'
import { cx, card } from '../../utils/ui.js'
import Avatar from '../../components/common/Avatar.jsx'
import { GhStrip } from './GithubPr.jsx'
import PrChanges from './PrChanges.jsx'
import { prUrlsOf, parsePrUrl } from './github.js'

const linkRow = (label, url) =>
  url ? (
    <div className="flex items-baseline gap-2 text-sm">
      <span className="w-24 shrink-0 text-xs text-muted">{label}</span>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="min-w-0 truncate text-accent-bright hover:underline"
      >
        {url}
      </a>
    </div>
  ) : null

export default function PrDetail({ pr, user, onBack, onEdit, onDelete, onNotify, ghByUrl = {}, ghConnected = false }) {
  const [comments, setComments] = useState([])
  const [body, setBody] = useState('')
  const [posting, setPosting] = useState(false)

  const isOwner = pr.authorEmail === user.email
  const canStatus = isOwner || (pr.reviewers || []).includes(user.email)
  const prUrls = prUrlsOf(pr)
  // every linked PR merged on GitHub, but the board still says otherwise
  const allMerged =
    pr.status !== 'merged' &&
    prUrls.length > 0 &&
    prUrls.every((u) => ghByUrl[u]?.ok && ghByUrl[u].pr.state === 'merged')

  useEffect(() => {
    return watchComments(
      pr.id,
      setComments,
      (err) => onNotify(err.message, true),
    )
  }, [pr.id])

  const changeStatus = async (id) => {
    if (id === pr.status) return // no write, no duplicate owner notification
    try {
      await setStatus(pr.id, id)
      // Tell the PR owner their post changed status (skipped when the owner
      // did it themselves — sendNotifications filters out self).
      sendNotifications({
        type: 'pr_status_changed',
        toEmails: [pr.authorEmail],
        from: user,
        refId: pr.id,
        title: pr.title,
        extra: { statusLabel: statusMeta(id).label },
      }).catch((err) => console.warn('[notify] status-change inbox write failed:', err.message))
    } catch (err) {
      onNotify(err.message, true)
    }
  }

  const postingRef = useRef(false) // ⌘/Ctrl+Enter bypasses the disabled button
  const postComment = async (e) => {
    e.preventDefault()
    const text = body.trim()
    if (!text || postingRef.current) return
    postingRef.current = true
    setPosting(true)
    try {
      await addComment(pr.id, {
        authorEmail: user.email,
        authorName: user.name,
        body: text,
      })
      setBody('')
      // @mentioned members get a mention notification; the PR owner gets the
      // plain "commented" one unless they were mentioned (no double-notify).
      const mentioned = extractMentionEmails(text)
      sendNotifications({
        type: 'pr_mention',
        toEmails: mentioned,
        from: user,
        refId: pr.id,
        title: pr.title,
      }).catch((err) => console.warn('[notify] mention inbox write failed:', err.message))
      if (!mentioned.includes(pr.authorEmail)) {
        sendNotifications({
          type: 'pr_comment',
          toEmails: [pr.authorEmail],
          from: user,
          refId: pr.id,
          title: pr.title,
        }).catch((err) => console.warn('[notify] comment inbox write failed:', err.message))
      }
    } catch (err) {
      onNotify(err.message, true)
    } finally {
      postingRef.current = false
      setPosting(false)
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="rounded-full border border-line bg-panel px-4 py-1.5 text-[13px] text-ink-soft hover:border-line-strong hover:text-ink"
          onClick={onBack}
        >
          ← Board
        </button>
        <span className="flex-1" />
        {isOwner && (
          <>
            <button
              className="rounded-full border border-line bg-panel px-4 py-1.5 text-[13px] text-ink-soft hover:border-accent hover:text-accent-bright"
              onClick={onEdit}
            >
              Edit
            </button>
            <button
              className="rounded-full border border-line bg-panel px-4 py-1.5 text-[13px] text-ink-soft hover:border-danger hover:text-danger"
              onClick={onDelete}
            >
              Delete
            </button>
          </>
        )}
      </div>

      <div
        className={`${card} p-5 pl-6`}
        style={{ borderLeftColor: statusMeta(pr.status).color, borderLeftWidth: '4px' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{pr.title}</h2>
          <PrStatusBadge status={pr.status} />
        </div>
        <p className="mt-1 text-xs text-muted">
          by {emailUsername(pr.authorEmail || '')} · updated {fmtTime(pr.updatedAt)}
        </p>

        {allMerged && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-violet/40 bg-violet-soft px-4 py-2.5 text-[13px] text-violet">
            <span className="min-w-0 flex-1">
              {prUrls.length > 1 ? 'All linked PRs are' : 'This PR is'} merged on GitHub, but still “{statusMeta(pr.status).label}” here.
            </span>
            {canStatus && (
              <button
                onClick={() => changeStatus('merged')}
                className="rounded-full border border-violet/60 bg-panel px-3.5 py-1 text-xs font-semibold text-violet hover:bg-violet hover:text-bg"
              >
                Mark as Merged
              </button>
            )}
          </div>
        )}

        <div className="mt-4 grid gap-3">
          {prUrls.map((u, i) => (
            <div key={u + i} className="min-w-0">
              {linkRow(i === 0 ? 'Main PR' : `PR #${i + 1}`, u)}
              <div className="sm:pl-26">
                <GhStrip result={ghByUrl[u]} detail loading={ghConnected && !!parsePrUrl(u)} />
                {ghByUrl[u]?.ok && ghByUrl[u].pr.title && ghByUrl[u].pr.title !== pr.title && (
                  <p className="mt-1 text-xs text-muted">“{ghByUrl[u].pr.title}”</p>
                )}
              </div>
            </div>
          ))}
          {linkRow('Jira spec', pr.jiraSpec)}
        </div>

        <div className="mt-4">
          <span className="text-xs text-muted">Reviewers</span>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {(pr.reviewers || []).map((email) => (
              <span
                key={email}
                className="flex items-center gap-1.5 rounded-full border border-line bg-field py-1 pr-3 pl-1 text-[13px] text-ink-soft"
              >
                <Avatar id={email} name={emailUsername(email)} className="grid size-5 place-items-center rounded-full text-[10px] font-bold text-bg" />
                {emailUsername(email)}
              </span>
            ))}
          </div>
        </div>

        {pr.detail && (
          <div className="mt-4">
            <span className="text-xs text-muted">Detail</span>
            <p className="mt-1 text-sm whitespace-pre-wrap text-ink-soft">{pr.detail}</p>
          </div>
        )}

        <div className="mt-5 border-t border-line pt-4">
          <span className="text-xs text-muted">
            {canStatus ? 'Set status' : 'Status (reviewers/owner can change)'}
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            {PR_STATUSES.map((s) => (
              <button
                key={s.id}
                disabled={!canStatus}
                onClick={() => changeStatus(s.id)}
                className={cx(
                  'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                  pr.status === s.id
                    ? s.cls
                    : 'border-line bg-panel text-ink-soft hover:border-line-strong',
                  !canStatus && 'cursor-not-allowed opacity-50',
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <PrChanges urls={prUrls} ghByUrl={ghByUrl} connected={ghConnected} />

      {/* overflow-visible!: the @mention dropdown opens above the textarea and
          must not be clipped by the card when there are few comments */}
      <div className={`${card} overflow-visible! p-5`}>
        <h3 className="text-sm font-semibold">
          Comments <span className="text-muted">({comments.length})</span>
        </h3>
        <div className="mt-4 grid gap-4">
          {comments.length === 0 && (
            <p className="text-[13px] text-muted">No comments yet — start the discussion.</p>
          )}
          {comments.map((c) => {
            const who = emailUsername(c.authorEmail || c.authorName || '')
            return (
              <div key={c.id} className="flex gap-3">
                <Avatar id={c.authorEmail || who} name={who} className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-bg" />
                <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-line bg-field px-4 py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-ink">{who}</span>
                    <span className="text-xs text-muted">{fmtTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap text-ink-soft">
                    <MentionText text={c.body} />
                  </p>
                </div>
              </div>
            )
          })}
        </div>

        <form onSubmit={postComment} className="mt-5 flex gap-3">
          <Avatar id={user.email} name={user.name} className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-bg" />
          <div className="min-w-0 flex-1">
            <MentionTextarea
              className="min-h-20 w-full resize-y rounded-2xl border border-line bg-field px-3.5 py-2.5 text-sm text-ink transition-colors placeholder:text-muted focus:border-accent"
              placeholder="Write a comment… type @ to mention a teammate"
              value={body}
              setValue={setBody}
              disabled={posting}
              onPost={postComment}
            />
            <div className="mt-2 flex items-center justify-between">
              <span className="text-xs text-muted">@ to mention · ⌘/Ctrl + Enter to post</span>
              <button
                type="submit"
                disabled={posting || !body.trim()}
                className="rounded-full border border-accent bg-accent-soft px-5 py-2 text-sm font-semibold text-accent-bright transition-colors hover:bg-accent hover:text-bg disabled:opacity-50"
              >
                {posting ? 'Posting…' : 'Comment'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
