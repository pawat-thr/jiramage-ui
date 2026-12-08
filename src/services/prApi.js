import {
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore'
import { db } from './firebase.js'
import { teamStamp, inActiveTeam } from './teamsApi.js'

const prCol = () => collection(db, 'prs')
const prDoc = (id) => doc(db, 'prs', id)
const commentsCol = (prId) => collection(db, 'prs', prId, 'comments')

// Real-time list of all PRs, newest first.
export function watchPRs(cb, onError) {
  return onSnapshot(
    query(prCol(), orderBy('createdAt', 'desc')),
    (snap) => cb(snap.docs.filter((d) => inActiveTeam(d.data())).map((d) => ({ id: d.id, ...d.data() }))),
    onError,
  )
}

export function createPR(data) {
  return addDoc(prCol(), {
    ...data,
    ...teamStamp(), // PRs belong to the team they were opened in
    status: 'open',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
}

export function updatePR(id, patch) {
  return updateDoc(prDoc(id), { ...patch, updatedAt: serverTimestamp() })
}

export function deletePR(id) {
  return deleteDoc(prDoc(id))
}

export function setStatus(id, status) {
  return updateDoc(prDoc(id), { status, updatedAt: serverTimestamp() })
}

// GitHub says merged → Merged, ONCE: a transaction so two open boards (owner
// + reviewer) can't both flip it and both notify. Writes only status +
// updatedAt (what the rules allow reviewers). true = this call changed it.
export function markMergedFromGithub(id) {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(prDoc(id))
    if (!snap.exists() || snap.data().status === 'merged') return false
    tx.update(prDoc(id), { status: 'merged', updatedAt: serverTimestamp() })
    return true
  })
}

export function watchComments(prId, cb, onError) {
  return onSnapshot(
    query(commentsCol(prId), orderBy('createdAt', 'asc')),
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onError,
  )
}

export function addComment(prId, comment) {
  return addDoc(commentsCol(prId), { ...comment, createdAt: serverTimestamp() })
}
