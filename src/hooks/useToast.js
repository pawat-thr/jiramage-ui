import { useSyncExternalStore } from 'react'

// App-wide toast. The state lives OUTSIDE React's tree on purpose: showing or
// hiding a toast re-renders only <Toast/>, not the whole AppShell + the open
// page (Capacity's month grid re-rendered twice per toast before).
let current = null // { text, error }
let timer = null
const subs = new Set()
const set = (t) => {
  current = t
  for (const fn of subs) fn()
}

export function showToast(text, error = false) {
  clearTimeout(timer)
  set({ text, error })
  timer = setTimeout(() => set(null), 4000)
}
export const showError = (err) => showToast(String(err?.message || err), true)

const subscribe = (fn) => {
  subs.add(fn)
  return () => subs.delete(fn)
}
// The visible toast (only <Toast/> needs this).
export const useToastState = () => useSyncExternalStore(subscribe, () => current)

// Stable functions — safe in deps, never cause a re-render.
export function useToast() {
  return { showToast, showError }
}
