import { useEffect, useState } from 'react'
import ModalShell from '../../components/common/ModalShell.jsx'
import Spinner from '../../components/common/Spinner.jsx'
import { fetchTransitions, doTransition } from '../../services/jiraApi.js'
import { emptyState } from '../../utils/ui.js'

const optionBtn =
  'w-full rounded-xl border border-line bg-field px-3.5 py-2.5 text-left text-sm text-ink-soft hover:border-accent hover:text-accent-bright'

export default function TransitionModal({ issue, onClose, onDone, onError }) {
  const [transitions, setTransitions] = useState(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(null) // transition id being applied

  useEffect(() => {
    let on = true
    setTransitions(null)
    setFailed(false)
    fetchTransitions(issue.key)
      .then((t) => on && setTransitions(t))
      .catch((err) => {
        if (!on) return
        setFailed(true) // no endless spinner
        onError(err)
      })
    return () => {
      on = false
    }
  }, [issue.key])

  const pick = async (t) => {
    if (busy) return // a double-click must not move the card twice
    setBusy(t.id)
    try {
      await doTransition(issue.key, t.id)
      onDone(`${issue.key} moved to ${t.name}`)
    } catch (err) {
      onError(err)
      setBusy(null)
    }
  }

  return (
    <ModalShell title={`Move ${issue.key}`} subtitle={issue.fields.summary} onClose={onClose}>
      {failed ? (
        <div className={emptyState}>Couldn't load transitions — close and try again.</div>
      ) : transitions === null ? (
        <Spinner label="" className="py-6" />
      ) : (
        <div className="grid max-h-[300px] gap-1.5 overflow-y-auto">
          {transitions.map((t) => (
            <button
              key={t.id}
              className={`${optionBtn} disabled:cursor-default disabled:opacity-60`}
              disabled={!!busy}
              onClick={() => pick(t)}
            >
              {busy === t.id ? `Moving to ${t.name}…` : t.name}
            </button>
          ))}
          {!transitions.length && <div className={emptyState}>No transitions available.</div>}
        </div>
      )}
    </ModalShell>
  )
}
