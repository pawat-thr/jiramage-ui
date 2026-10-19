// Minimal renderer for Atlassian Document Format (Jira v3 descriptions/comments).
// Covers the common nodes; unknown nodes fall back to rendering their children.
import { useEffect, useState } from 'react'

// Full-size image viewer. Navigating to the attachment URL would DOWNLOAD it
// (Jira sends Content-Disposition: attachment), so we show it in an overlay —
// <img> ignores that header. Click anywhere or Esc to close.
function ImageItem({ att, src }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`${att.filename} — click to view full size`}>
        <img
          src={src}
          alt={att.filename}
          loading="lazy"
          className="max-h-80 max-w-full cursor-zoom-in rounded-xl border border-line"
        />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={att.filename}
          className="zoom-normal fixed inset-0 z-50 grid animate-fade cursor-zoom-out place-items-center bg-backdrop p-6"
          onClick={() => setOpen(false)}
        >
          <figure className="grid justify-items-center gap-2">
            <img src={src} alt={att.filename} className="max-h-[85vh] max-w-[92vw] rounded-xl shadow-lift" />
            <figcaption className="text-xs text-ink-soft">
              {att.filename} · click or Esc to close
            </figcaption>
          </figure>
        </div>
      )}
    </>
  )
}

function TextNode({ node }) {
  let el = node.text
  for (const mark of node.marks || []) {
    if (mark.type === 'strong') el = <strong>{el}</strong>
    else if (mark.type === 'em') el = <em>{el}</em>
    else if (mark.type === 'strike') el = <s>{el}</s>
    else if (mark.type === 'underline') el = <u>{el}</u>
    else if (mark.type === 'code')
      el = <code className="rounded bg-panel-soft px-1 py-0.5 font-mono text-[13px]">{el}</code>
    else if (mark.type === 'link')
      el = (
        <a
          className="text-accent-bright hover:underline"
          href={mark.attrs?.href}
          target="_blank"
          rel="noreferrer"
        >
          {el}
        </a>
      )
  }
  return el
}

// Inline media: the ADF node's `alt` is the attachment filename — match it to
// the issue's attachment list and stream the bytes through the /jira proxy.
function MediaItem({ node, atts }) {
  const alt = node.attrs?.alt
  const att = (atts || []).find((a) => a.filename === alt)
  if (!att)
    return (
      <div className="rounded-xl border border-dashed border-line px-3 py-2 text-xs text-muted italic">
        {alt || 'Attachment'} — open the card in Jira to view
      </div>
    )
  const src = `/jira/rest/api/3/attachment/content/${att.id}`
  const mime = att.mimeType || ''
  if (mime.startsWith('image/')) return <ImageItem att={att} src={src} />
  if (mime.startsWith('video/'))
    return (
      <video
        src={src}
        controls
        preload="metadata"
        title={att.filename}
        className="max-h-80 max-w-full rounded-xl border border-line bg-black"
      />
    )
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-field px-3 py-1.5 text-[13px] text-ink-soft hover:border-accent hover:text-accent-bright"
    >
      📎 {att.filename}
    </a>
  )
}

function Node({ node, atts }) {
  const kids = (node.content || []).map((n, i) => <Node key={i} node={n} atts={atts} />)

  switch (node.type) {
    case 'doc':
      return <>{kids}</>
    case 'paragraph':
      return <p className="min-h-[1em] text-sm leading-relaxed text-ink-soft">{kids}</p>
    case 'text':
      return <TextNode node={node} />
    case 'hardBreak':
      return <br />
    case 'heading': {
      const Tag = `h${Math.min(6, node.attrs?.level || 3)}`
      return <Tag className="mt-2 text-sm font-semibold text-ink">{kids}</Tag>
    }
    case 'bulletList':
      return <ul className="list-disc pl-5 text-sm text-ink-soft">{kids}</ul>
    case 'orderedList':
      return <ol className="list-decimal pl-5 text-sm text-ink-soft">{kids}</ol>
    case 'listItem':
      return <li className="my-0.5">{kids}</li>
    case 'codeBlock':
      return (
        <pre className="overflow-x-auto rounded-xl border border-line bg-panel-soft p-3 font-mono text-[13px] text-ink-soft">
          {(node.content || []).map((n) => n.text || '').join('')}
        </pre>
      )
    case 'blockquote':
      return <blockquote className="border-l-2 border-line-strong pl-3 text-sm text-muted">{kids}</blockquote>
    case 'rule':
      return <hr className="border-line" />
    case 'panel':
      return <div className="rounded-xl border border-line bg-panel-soft p-3">{kids}</div>
    case 'mention':
      return <span className="font-medium text-accent-bright">{node.attrs?.text || '@user'}</span>
    case 'emoji':
      return <span>{node.attrs?.text || node.attrs?.shortName || ''}</span>
    case 'status':
      return (
        <span className="rounded border border-line bg-panel-soft px-1.5 text-xs">
          {node.attrs?.text}
        </span>
      )
    case 'inlineCard':
      return (
        <a
          className="text-accent-bright hover:underline"
          href={node.attrs?.url}
          target="_blank"
          rel="noreferrer"
        >
          {node.attrs?.url}
        </a>
      )
    case 'date':
      return <span>{node.attrs?.timestamp ? new Date(Number(node.attrs.timestamp)).toLocaleDateString() : ''}</span>
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <tbody>{kids}</tbody>
          </table>
        </div>
      )
    case 'tableRow':
      return <tr>{kids}</tr>
    case 'tableHeader':
      return <th className="border border-line bg-panel-soft px-2.5 py-1.5 text-left font-semibold">{kids}</th>
    case 'tableCell':
      return <td className="border border-line px-2.5 py-1.5 align-top text-ink-soft">{kids}</td>
    case 'taskList':
      return <ul className="pl-1 text-sm text-ink-soft">{kids}</ul>
    case 'taskItem':
      return (
        <li className="my-0.5 list-none">
          <span className="mr-1.5">{node.attrs?.state === 'DONE' ? '☑' : '☐'}</span>
          {kids}
        </li>
      )
    case 'expand':
    case 'nestedExpand':
      return (
        <div className="rounded-xl border border-line p-3">
          {node.attrs?.title && <div className="mb-1 text-sm font-semibold">{node.attrs.title}</div>}
          {kids}
        </div>
      )
    case 'mediaSingle':
    case 'mediaGroup':
      return <div className="flex flex-wrap gap-2">{kids}</div>
    case 'media':
      return <MediaItem node={node} atts={atts} />
    default:
      return kids.length ? <>{kids}</> : null
  }
}

export default function AdfContent({ doc, attachments }) {
  if (!doc) return <p className="text-sm text-muted italic">No description.</p>
  if (typeof doc === 'string') return <p className="text-sm break-words whitespace-pre-wrap text-ink-soft">{doc}</p>
  // [overflow-wrap:anywhere]: a pasted 400-char URL (long Datadog links are
  // common in defects) is one unbreakable token — without this it widens the
  // whole card grid and the phone layout scrolls sideways (DX-34150).
  return (
    <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
      <Node node={doc} atts={attachments} />
    </div>
  )
}
