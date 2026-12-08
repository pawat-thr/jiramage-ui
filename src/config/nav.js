// The app's page map — pure (no React, no Firebase import) so it is unit
// testable. App.jsx builds it once with the real `firebaseEnabled` flag.
//
// `inSidebar: false` = a real route with no sidebar entry (Inbox is reached
// from the header bell's "View all in Inbox"). Number-key shortcuts follow
// the order the user actually SEES in the sidebar, so hidden routes never
// shift them.
export function buildRoutes(firebaseOn) {
  return [
    { id: 'dashboard', label: 'Dashboard', path: '/' },
    { id: 'tasks', label: 'Tasks', path: '/tasks' },
    { id: 'delivery', label: 'Delivery Tracking (beta)', path: '/delivery' },
    { id: 'gen', label: 'Spec Wizard (beta)', path: '/subtask-gen' },
    { id: 'capacity', label: 'Capacity Planner (beta)', path: '/capacity' },
    // Firebase-backed pages exist only in team mode.
    ...(firebaseOn
      ? [
          { id: 'board', label: 'Team Board', path: '/team-board' },
          { id: 'pr', label: 'PR Review', path: '/pr-review' },
          { id: 'inbox', label: 'Inbox', path: '/inbox', inSidebar: false },
          { id: 'teamage', label: 'Teamage', path: '/teamage' },
        ]
      : []),
    { id: 'settings', label: 'Settings', path: '/settings' },
  ]
}

// What this user's sidebar lists: no hidden routes, and Teamage for leads only.
export const sidebarItemsOf = (routes, role) =>
  routes.filter((t) => t.inSidebar !== false && (t.id !== 'teamage' || role === 'lead'))

// '1'..'9' → page id, in sidebar order.
export const navKeysOf = (items) =>
  Object.fromEntries(items.slice(0, 9).map((t, i) => [String(i + 1), t.id]))

// Which route owns this pathname? Prefix match so detail routes
// (/delivery/DX-123, /team-board/<id>, …) keep their parent page active.
export const routeOf = (routes, pathname) =>
  routes.find((t) => t.path !== '/' && (pathname === t.path || pathname.startsWith(t.path + '/'))) ||
  null

// Pre-0.1.9-beta.2 addresses (bookmarks, old links): My Tasks + Team Task
// merged into Tasks — "mine" is the ?mine=1 toggle on the same page.
// Integration Plan was removed in the same version (→ falls through to home).
export const LEGACY_PATHS = { '/my-tasks': '/tasks?mine=1', '/team-task': '/tasks' }
