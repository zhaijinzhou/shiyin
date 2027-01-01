import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import type { Episode, LibrarySnapshot, Settings } from '@shared/contracts'
import { buildMediaSessionMetadata, mediaSessionPlaybackState } from '@shared/media-session'

/**
 * 系统媒体会话（Windows SMTC / 媒体键）：
 * 同步封面/标题元数据、playbackState、进度条与系统媒体动作回调。
 */
export function usePlayerMediaSession(deps: {
  episodeId: string | null
  playing: boolean
  appName: string
  snapshotRef: MutableRefObject<LibrarySnapshot | null>
  settingsRef: MutableRefObject<Settings>
  toggle: () => void
  next: () => void
  previous: () => void
  skip: (delta: number) => void
  seekTo: (seconds: number) => void
}): {
  updateMetadata: (episode: Episode | null) => void
  syncPositionState: (audio: HTMLAudioElement, position: number) => void
} {
  const { episodeId, playing, appName, snapshotRef, settingsRef, toggle, next, previous, skip, seekTo } = deps
  const lastPositionStateAtRef = useRef(0)

  const updateMetadata = useCallback(
    (episode: Episode | null) => {
      if (!('mediaSession' in navigator)) return
      const metadata = buildMediaSessionMetadata({
        episode,
        podcasts: snapshotRef.current?.podcasts ?? [],
        appName
      })
      if (!metadata) {
        navigator.mediaSession.metadata = null
        return
      }
      try {
        navigator.mediaSession.metadata = new MediaMetadata(metadata)
      } catch (error) {
        console.error('[player] 媒体会话元数据失败', error)
      }
    },
    [appName, snapshotRef]
  )

  const syncPositionState = useCallback((audio: HTMLAudioElement, position: number) => {
    const now = Date.now()
    if (
      !('mediaSession' in navigator) ||
      !Number.isFinite(audio.duration) ||
      audio.duration <= 0 ||
      now - lastPositionStateAtRef.current <= 1000
    ) {
      return
    }
    lastPositionStateAtRef.current = now
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate,
        position: Math.min(position, audio.duration)
      })
    } catch {
      /* 部分 Chromium 版本不支持 */
    }
  }, [])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.playbackState = mediaSessionPlaybackState({ episodeId, playing })
    } catch {
      /* 旧 Chromium 忽略 */
    }
  }, [episodeId, playing])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => toggle()],
      ['pause', () => toggle()],
      ['nexttrack', () => next()],
      ['previoustrack', () => previous()],
      ['seekbackward', (details) => skip(-(details.seekOffset ?? settingsRef.current.skipBackSec))],
      ['seekforward', (details) => skip(details.seekOffset ?? settingsRef.current.skipForwardSec)],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime === 'number') seekTo(details.seekTime)
        }
      ]
    ]
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch {
        /* 某些动作在旧 Chromium 不支持 */
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null)
        } catch {
          /* ignore */
        }
      }
    }
  }, [next, previous, seekTo, settingsRef, skip, toggle])

  return { updateMetadata, syncPositionState }
}
