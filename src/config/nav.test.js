import { describe, it, expect } from 'vitest'
import { buildRoutes, sidebarItemsOf, navKeysOf, routeOf, LEGACY_PATHS } from './nav.js'

const ids = (items) => items.map((t) => t.id)

describe('nav — page map (0.1.9-beta.2 menu cleanup)', () => {
  it('My Tasks + Team Task are ONE Tasks page; Integration Plan is gone', () => {
    for (const on of [true, false]) {
      const r = ids(buildRoutes(on))
      expect(r).toContain('tasks')
      expect(r).not.toContain('my')
      expect(r).not.toContain('team')
      expect(r).not.toContain('integration')
    }
  })

  it('individual mode has no Firebase pages at all', () => {
    expect(ids(buildRoutes(false))).toEqual(['dashboard', 'tasks', 'delivery', 'gen', 'capacity', 'settings'])
  })

  it('Inbox stays a real route in team mode but is NOT in the sidebar', () => {
    const routes = buildRoutes(true)
    expect(routeOf(routes, '/inbox')?.id).toBe('inbox')
    expect(ids(sidebarItemsOf(routes, 'lead'))).not.toContain('inbox')
  })

  it('Teamage shows for leads only', () => {
    const routes = buildRoutes(true)
    expect(ids(sidebarItemsOf(routes, 'lead'))).toContain('teamage')
    expect(ids(sidebarItemsOf(routes, 'member'))).not.toContain('teamage')
    expect(ids(sidebarItemsOf(routes, undefined))).not.toContain('teamage')
  })

  it('number keys follow the VISIBLE sidebar order (hidden routes never shift them)', () => {
    const lead = navKeysOf(sidebarItemsOf(buildRoutes(true), 'lead'))
    expect(lead).toEqual({
      1: 'dashboard', 2: 'tasks', 3: 'delivery', 4: 'gen', 5: 'capacity',
      6: 'board', 7: 'pr', 8: 'teamage', 9: 'settings',
    })
    const member = navKeysOf(sidebarItemsOf(buildRoutes(true), 'member'))
    expect(member[8]).toBe('settings') // Teamage skipped → Settings moves up
    expect(Object.values(member)).not.toContain('inbox')
  })

  it('only single-digit keys exist', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}` }))
    expect(Object.keys(navKeysOf(many))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
  })

  it('detail routes keep their parent page active; unknown paths match nothing', () => {
    const routes = buildRoutes(true)
    expect(routeOf(routes, '/delivery/DX-1/DX-2')?.id).toBe('delivery')
    expect(routeOf(routes, '/pr-review/abc')?.id).toBe('pr')
    expect(routeOf(routes, '/tasksx')).toBeNull()
    expect(routeOf(routes, '/integration')).toBeNull()
  })

  it('old My Tasks / Team Task addresses redirect into Tasks', () => {
    expect(LEGACY_PATHS['/my-tasks']).toBe('/tasks?mine=1')
    expect(LEGACY_PATHS['/team-task']).toBe('/tasks')
  })
})
