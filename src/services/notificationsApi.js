import {
  collection,
  query,
  where,
  onSnapshot,
  writeBatch,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp,
} from 'firebase/firestore'
import { db } from './firebase.js'
import { teamStamp, inActiveTeam } from './teamsApi.js'

const notifCol = () => collection(db, 'notifications')
const notifDoc = (id) => doc(db, 'notifications', id)

// Live inbox for one user, newest first. No orderBy in the query (a where +
// orderBy combo would need a composite index) — we sort client-side instead.
export function watchInbox(toEmail, cb, onError) {
  return onSnapshot(
    query(notifCol(), where('toEmail', '==', toEmail)),
    (snap) => {
      const items = snap.docs.filter((d) => inActiveTeam(d.data())).map((d) => ({ id: d.id, ...d.data() }))
      items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
      cb(items)
    },
    onError,
  )
}

export const markRead = (id) => updateDoc(notifDoc(id), { read: true })

export const deleteNotification = (id) => deleteDoc(notifDoc(id))

// Retention sweep: the inbox collection would otherwise grow forever. Once per
// session, silently delete the user's READ notifications older than `days`.
// (Rules only let the recipient delete their own, which is exactly the set
// watchInbox returns.)
export const PRUNE_AFTER_DAYS = 30
let pruned = false

export function pruneOldNotifications(items, days = PRUNE_AFTER_DAYS) {
  if (pruned) return Promise.resolve(0)
  pruned = true
  const cutoff = Date.now() / 1000 - days * 86400
  const old = (items || []).filter((n) => n.read && (n.createdAt?.seconds || Infinity) < cutoff)
  if (!old.length) return Promise.resolve(0)
  const batch = writeBatch(db)
  for (const n of old.slice(0, 400)) batch.delete(notifDoc(n.id))
  return batch.commit().then(() => old.length)
}

// Firestore caps a batch at 500 writes — chunk so 600 unread still works.
export async function markAllRead(ids) {
  const all = [...(ids || [])]
  for (let i = 0; i < all.length; i += 450) {
    const batch = writeBatch(db)
    for (const id of all.slice(i, i + 450)) batch.update(notifDoc(id), { read: true })
    await batch.commit()
  }
}

// One notification per recipient (self excluded), written in a single batch.
// type: 'pr_review_assigned' | 'pr_status_changed' | 'pr_comment'
// extra: type-specific fields (e.g. { statusLabel } for status changes).
export function sendNotifications({ type, toEmails, from, refId, title, extra = {} }) {
  const targets = (toEmails || []).filter((e) => e && e !== from.email)
  if (!targets.length) return Promise.resolve()
  const batch = writeBatch(db)
  for (const toEmail of targets) {
    batch.set(doc(notifCol()), {
      ...teamStamp(), // inbox history stays with the team it happened in
      type,
      toEmail,
      fromEmail: from.email,
      fromName: from.name || from.email,
      refId,
      title,
      ...extra,
      read: false,
      createdAt: serverTimestamp(),
    })
  }
  return batch.commit()
}
