import { useEffect, useRef, useState } from 'react'
import type { LibraryCommand, LibraryResult, LocalQueue, TrackQuery } from '../../../shared/library'

type QueueAction = Extract<LibraryCommand, { type: 'play' | 'step' | 'repeat' | 'shuffle' }>
type Playback = { revision: number; auto: boolean; position: number }
type EndAction = Extract<LibraryCommand, { type: 'step' }>

export function useLocalQueue() {
  const [queue, setQueue] = useState<LocalQueue>()
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [useLegacy, setUseLegacy] = useState(false)
  const [playback, setPlayback] = useState<Playback>({ revision: 0, auto: false, position: 0 })
  const restore = useRef<Playback | undefined>(undefined)
  const latestTrack = useRef<string | undefined>(undefined)
  const lastWrite = useRef(0)
  const inFlight = useRef(false)
  const playbackRevision = useRef(0)
  const deferredEnd = useRef<{ command: EndAction; revision: number } | undefined>(undefined)

  useEffect(() => {
    let current = true
    function refresh(initial = false) {
      void window.vkMusic.commandLibrary({ type: 'queue' }).then((next) => {
        if (!current) return
        setQueue(next)
        const trackChanged = latestTrack.current !== next.track?.id
        latestTrack.current = next.track?.id
        if (trackChanged && !initial) restore.current = undefined
        if (initial) {
          const restored = { revision: 0, auto: false, position: next.position }
          restore.current = restored
          setPlayback(restored)
        }
      }).catch(() => {
        if (current) setFailed(true)
      }).finally(() => {
        if (current && initial) setLoaded(true)
      })
    }
    refresh(true)
    const unsubscribe = window.vkMusic.onLibraryChanged(() => refresh())
    return () => {
      current = false
      unsubscribe()
    }
  }, [])

  function remember(element: HTMLAudioElement, track: string | undefined, force = false) {
    if (!track || latestTrack.current !== track || element.readyState === 0 ||
      !Number.isFinite(element.currentTime) || (!force && Date.now() - lastWrite.current < 2000)) return
    lastWrite.current = Date.now()
    void window.vkMusic.commandLibrary({ type: 'position', track, seconds: element.currentTime }).catch(() => setFailed(true))
  }

  function suspend(element: HTMLAudioElement, track: string | undefined) {
    if (!track) return
    remember(element, track, true)
    restore.current = { revision: playbackRevision.current, auto: false, position: element.currentTime }
  }

  function resume(element: HTMLAudioElement, revision: number) {
    const requested = restore.current?.revision === revision
      ? restore.current : { auto: false, position: queue?.position ?? 0 }
    restore.current = undefined
    if (requested.position > 0 && Number.isFinite(element.duration)) {
      element.currentTime = Math.min(requested.position, element.duration)
    }
    if (requested.auto) void element.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFailed(true)
    })
  }

  async function act<C extends QueueAction>(command: C, prepare?: () => Promise<boolean>) {
    if (inFlight.current) {
      if (command.type === 'step' && command.direction === 'ended') {
        deferredEnd.current = { command, revision: playbackRevision.current }
      }
      return
    }
    inFlight.current = true
    setBusy(true)
    setFailed(false)
    try {
      if (prepare && !await prepare()) return
      const result: LibraryResult<C> = await window.vkMusic.commandLibrary(command)
      setQueue(result)
      if (command.type === 'play' || ('advanced' in result && result.advanced)) {
        latestTrack.current = result.track?.id
        setUseLegacy(false)
        const requested = { revision: ++playbackRevision.current, auto: true, position: 0 }
        restore.current = requested
        setPlayback(requested)
      }
    } catch {
      setFailed(true)
    } finally {
      inFlight.current = false
      const deferred = deferredEnd.current
      deferredEnd.current = undefined
      if (deferred?.revision === playbackRevision.current && deferred.command.track === latestTrack.current) {
        void act(deferred.command)
      } else {
        setBusy(false)
      }
    }
  }

  const current = useLegacy || !queue?.active ? null : queue.track
  const play = (track: string, query: TrackQuery, prepare?: () => Promise<boolean>) =>
    act({ type: 'play', track, query }, prepare)
  const step = (direction: 'next' | 'previous' | 'ended') =>
    current ? act({ type: 'step', direction, track: current.id }) : undefined

  return { queue, current, loaded, failed, busy, playback, remember, suspend, resume, act, play, step, setUseLegacy }
}
