import { useCallback, useEffect, useRef, useState } from 'react'
import { refreshEvery } from '../../config/appConfig.js'
import { githubStatus, githubDisconnect, fetchGithubPrs } from '../../services/githubApi.js'

// GitHub connection + live data for a set of PR links.
// - when the set GROWS (e.g. you open a Merged card), only the NEW links are
//   fetched — the rest of the board isn't reloaded for it
// - every REFRESH_INTERVAL the whole current set refreshes
// Results MERGE, so a refresh never blanks a card. Nothing is written (read-only).
export function useGithub(urls) {
  const [gh, setGh] = useState(null) // /github/status, null while probing
  const [byUrl, setByUrl] = useState({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const byUrlRef = useRef(byUrl)
  byUrlRef.current = byUrl
  const gen = useRef(0) // bumped on disconnect: late answers are dropped
  const key = [...new Set((urls || []).filter(Boolean))].sort().join('\n')
  const keyRef = useRef(key) // the timer reads the CURRENT set without re-arming
  keyRef.current = key

  useEffect(() => {
    let alive = true
    githubStatus().then((s) => alive && setGh(s))
    return () => {
      alive = false
    }
  }, [])

  const reloadStatus = useCallback(async () => {
    const s = await githubStatus({ fresh: true })
    setGh(s)
    return s
  }, [])

  const load = useCallback(
    async ({ missingOnly = false } = {}) => {
      const k = keyRef.current
      let list = k ? k.split('\n') : []
      if (missingOnly) list = list.filter((u) => !(u in byUrlRef.current))
      if (!list.length) return
      const g = gen.current
      setLoading(true)
      try {
        const res = await fetchGithubPrs(list)
        if (g !== gen.current) return
        setByUrl((prev) => ({ ...prev, ...res }))
        setError(null)
      } catch (e) {
        if (g !== gen.current) return
        if (e.code === 'not_connected') reloadStatus()
        else {
          setError(e.message)
          // never leave a card spinning: mark links we had nothing for
          setByUrl((prev) => {
            const next = { ...prev }
            for (const u of list) if (!next[u]) next[u] = { ok: false, error: 'load_failed' }
            return next
          })
        }
      } finally {
        if (g === gen.current) setLoading(false)
      }
    },
    [reloadStatus],
  )

  const connected = Boolean(gh?.connected)
  useEffect(() => {
    if (connected && key) load({ missingOnly: true })
  }, [connected, key, load])
  // Full refresh on a steady timer — opening a card or a board snapshot no
  // longer restarts it. Hidden tabs skip the tick (saves the user's GitHub
  // quota) and catch up once when they're shown again.
  useEffect(() => {
    if (!connected) return
    let missed = false
    const tick = () => {
      if (document.hidden) missed = true
      else load()
    }
    const onShow = () => {
      if (!document.hidden && missed) {
        missed = false
        load()
      }
    }
    const t = setInterval(tick, refreshEvery())
    document.addEventListener('visibilitychange', onShow)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [connected, load])

  const disconnect = useCallback(async () => {
    await githubDisconnect()
    gen.current++
    setByUrl({})
    await reloadStatus()
  }, [reloadStatus])

  return { gh, connected, byUrl, loading, error, reload: load, disconnect }
}
