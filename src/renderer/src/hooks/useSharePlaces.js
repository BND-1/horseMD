import { useCallback, useEffect, useRef, useState } from 'react'
import { movedPath } from '../lib/moved-path.js'

// Folders and documents on a network share, while the share comes and goes
// (user report 2026-12-28: after the connection dropped, or HorseMD or the
// Mac was restarted, the folder had to be added to the workspace again).
// Main knows which share an address belongs to (main/share-places.js):
//   - mounted at another address (/Volumes/x-1 instead of /Volumes/x): the
//     workspace folder, the open documents, the recent ones and what is kept
//     for them follow, without a question;
//   - not connected: the folder stays, marked, with a button that connects
//     it; documents of the last session wait (`waitingRef`) and open when it
//     is back, instead of being dropped from the session.
// Asked at start, when the window comes to the front or something changed in
// a folder, and every few seconds while a path is on a share or away.

export const PLACES_POLL_MS = 4000
export const PLACES_MOVED_EVENT = 'hm:places-moved'
const pollInterval = () => Number(globalThis.__hmPlacesPollMs) || PLACES_POLL_MS
const NOWHERE = { away: [], canConnect: [] }
const sameList = (a, b) => a.length === b.length && a.every((path, i) => path === b[i])

export function useSharePlaces({ enabled, folderRoots, refreshNonce, tabsRef, waitingRef, onMoved, onFoldersBack, onFilesBack }) {
  const [places, setPlaces] = useState(NOWHERE)
  const rootsRef = useRef(folderRoots)
  rootsRef.current = folderRoots
  const actRef = useRef(null)
  actRef.current = { onMoved, onFoldersBack, onFilesBack }
  const awayRef = useRef([])
  const lookRef = useRef(null)
  const foldersKey = [...folderRoots].sort().join('\n')

  useEffect(() => {
    if (!enabled || typeof window.api?.checkPlaces !== 'function') return undefined
    let stopped = false
    let timer = null
    let looking = null
    const look = async () => {
      const waiting = waitingRef.current
      const roots = rootsRef.current
      const files = [...new Set([...tabsRef.current.map((tab) => tab.path).filter(Boolean), ...waiting])]
      if (!roots.length && !files.length) return false
      const answer = await window.api.checkPlaces({ roots, files })
      if (stopped || !answer) return false
      const move = (path) => answer.moved.reduce((at, { from, to }) => (at === path ? movedPath(at, from, to) : at), path)
      for (const { from, to } of answer.moved) {
        waitingRef.current = waitingRef.current.map((path) => movedPath(path, from, to))
        actRef.current.onMoved(from, to)
      }
      const away = roots.filter((root) => answer.away.includes(root))
      // (A folder at a new address is watched and listed as a new one.)
      const back = awayRef.current.filter((root) => roots.includes(root) && !away.includes(root) && move(root) === root)
      awayRef.current = away
      const canConnect = away.filter((root) => answer.canConnect.includes(root))
      setPlaces((current) => (sameList(current.away, away) && sameList(current.canConnect, canConnect) ? current : { away, canConnect }))
      if (back.length) actRef.current.onFoldersBack(back)
      const ready = waiting.filter((path) => !answer.away.includes(path)).map(move)
      if (ready.length) {
        await actRef.current.onFilesBack(ready)
        waitingRef.current = waitingRef.current.filter((path) => !ready.includes(path))
      }
      return answer.shares || answer.away.length > 0
    }
    const run = () => {
      if (looking) return looking
      clearTimeout(timer)
      looking = look().catch(() => true).then((again) => {
        looking = null
        if (!stopped && again) timer = setTimeout(run, pollInterval())
      })
      return looking
    }
    lookRef.current = run
    run()
    window.addEventListener('focus', run)
    return () => {
      stopped = true
      clearTimeout(timer)
      window.removeEventListener('focus', run)
    }
  }, [enabled, foldersKey, tabsRef, waitingRef])

  // Something changed in a folder: it may be the folder itself that is gone.
  useEffect(() => { if (refreshNonce) lookRef.current?.() }, [refreshNonce])

  const lookAgain = useCallback(() => lookRef.current?.(), [])
  const connect = useCallback((path) => window.api.connectPlace?.(path), [])
  return { away: places.away, canConnect: places.canConnect, lookAgain, connect }
}
