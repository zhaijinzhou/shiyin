import { useEffect, type MutableRefObject } from 'react'
import type { AppEvent, Settings } from '@shared/contracts'
import { api } from '../../lib/api'

/** 绑定全局播放快捷键与主进程（托盘/迷你播放器/系统媒体键）转发来的命令事件。 */
export function usePlayerShortcuts(deps: {
  audioRef: MutableRefObject<HTMLAudioElement | null>
  settingsRef: MutableRefObject<Settings>
  getDuration: () => number
  getVolume: () => number
  toggle: () => void
  next: () => void
  previous: () => void
  skip: (delta: number) => void
  seekTo: (seconds: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
}): void {
  const { audioRef, settingsRef, getDuration, getVolume, toggle, next, previous, skip, seekTo, setVolume, toggleMute } =
    deps

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      const element = target as HTMLElement | null
      if (!element) return false
      const tag = element.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === 'k') {
          const search = document.querySelector<HTMLInputElement>('[data-search-input]')
          if (search) {
            event.preventDefault()
            search.focus()
          }
        }
        return
      }
      switch (event.key) {
        case ' ':
          event.preventDefault()
          toggle()
          break
        case 'ArrowLeft':
          event.preventDefault()
          skip(-settingsRef.current.skipBackSec)
          break
        case 'ArrowRight':
          event.preventDefault()
          skip(settingsRef.current.skipForwardSec)
          break
        case 'j':
        case 'J':
          skip(-settingsRef.current.skipBackSec)
          break
        case 'l':
        case 'L':
          skip(settingsRef.current.skipForwardSec)
          break
        case 'k':
        case 'K':
          toggle()
          break
        case 'm':
        case 'M':
          toggleMute()
          break
        case 'n':
        case 'N':
          next()
          break
        case 'p':
        case 'P':
          previous()
          break
        case 'f':
        case 'F':
          if (document.fullscreenElement) void document.exitFullscreen()
          else void document.documentElement.requestFullscreen().catch(() => undefined)
          break
        case '[':
          setVolume(Math.max(0, getVolume() - 0.05))
          break
        case ']':
          setVolume(Math.min(1, getVolume() + 0.05))
          break
        default: {
          if (/^[0-9]$/.test(event.key)) {
            const audio = audioRef.current
            const duration = audio && Number.isFinite(audio.duration) ? audio.duration : getDuration()
            if (duration > 0) seekTo((Number(event.key) / 10) * duration)
          }
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [audioRef, getDuration, getVolume, next, previous, seekTo, setVolume, settingsRef, skip, toggle, toggleMute])

  useEffect(() => {
    const off = api.onEvent((event: AppEvent) => {
      if (event.type !== 'command') return
      switch (event.command) {
        case 'play-pause':
          toggle()
          break
        case 'next':
          next()
          break
        case 'prev':
          previous()
          break
        case 'seek-forward':
          skip(settingsRef.current.skipForwardSec)
          break
        case 'seek-back':
          skip(-settingsRef.current.skipBackSec)
          break
        case 'seek-to':
          if (typeof event.seekTo === 'number' && Number.isFinite(event.seekTo)) seekTo(event.seekTo)
          break
      }
    })
    return off
  }, [next, previous, seekTo, settingsRef, skip, toggle])
}
