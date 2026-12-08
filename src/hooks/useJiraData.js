import { useCallback, useEffect, useRef, useState } from 'react'
import { refreshEvery } from '../config/appConfig.js'
import { fetchMyIssues, fetchTeamIssues, fetchStories } from '../services/jiraApi.js'

// Owns the Jira datasets: my issues load eagerly; team & stories lazily on first
// visit; everything already loaded auto-refreshes on CFG.refreshMs.
export function useJiraData(tab, onError) {
  const [myIssues, setMyIssues] = useState(null)
  const [teamIssues, setTeamIssues] = useState(null)
  const [storyIssues, setStoryIssues] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = (fetcher, setter) =>
    fetcher()
      .then((issues) => {
        setter(issues)
        setUpdatedAt(new Date())
        return true
      })
      .catch((err) => {
        onError(err)
        return false
      })

  const loadMy = useCallback(() => load(fetchMyIssues, setMyIssues), [onError])
  const loadTeam = useCallback(() => load(fetchTeamIssues, setTeamIssues), [onError])
  const loadStories = useCallback(() => load(fetchStories, setStoryIssues), [onError])

  useEffect(() => {
    loadMy()
  }, [loadMy])

  // datasets a page has asked for — refreshed by the timer even when their
  // first load FAILED (null), so a network blip doesn't leave a spinner forever
  const wanted = useRef({ team: false, stories: false })
  useEffect(() => {
    if ((tab === 'tasks' || tab === 'dashboard') && teamIssues === null) {
      wanted.current.team = true
      loadTeam()
    }
    if (tab === 'delivery' && storyIssues === null) {
      wanted.current.stories = true
      loadStories()
    }
  }, [tab, teamIssues, storyIssues, loadTeam, loadStories])

  useEffect(() => {
    const id = setInterval(() => {
      loadMy()
      if (wanted.current.team) loadTeam()
      if (wanted.current.stories) loadStories()
    }, refreshEvery())
    return () => clearInterval(id)
  }, [loadMy, loadTeam, loadStories])

  // Manual refresh with UI feedback: resolves true only if every fetch worked.
  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      // Tasks shows both datasets (team view + the "My tasks only" toggle),
      // like the dashboard — refresh both so flipping the toggle is fresh too.
      const jobs = tab === 'delivery' ? [loadStories()] : [loadMy(), loadTeam()]
      const results = await Promise.all(jobs)
      return results.every(Boolean)
    } finally {
      setRefreshing(false)
    }
  }, [tab, loadMy, loadTeam, loadStories])

  const reloadIssueLists = useCallback(() => {
    loadMy()
    if (teamIssues !== null) loadTeam()
  }, [loadMy, loadTeam, teamIssues])

  return { myIssues, teamIssues, storyIssues, updatedAt, refreshing, refresh, reloadIssueLists }
}
