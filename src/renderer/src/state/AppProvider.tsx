import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppEvent, LibrarySnapshot, Settings } from '@shared/contracts'
import { api, errorText } from '../lib/api'

/**
 * 应用级状态（渲染层唯一数据源）。
 *
 * - snapshot 只来自主进程推送（与 getSnapshot 首帧），渲染层不自行拼装领域数据；
 * - 导航、Toast、下载瞬时进度属于纯界面状态；
 * - 主题/字号/强调色通过 document 根节点 CSS 变量下发（REQ-11-004 / 11-005）。
 */

export type View =
  | { name: 'search' }
  | { name: 'discover' }
  | { name: 'library' }
  | { name: 'podcast'; podcastId: string }
  | { name: 'player'; episodeId: string }
  | { name: 'starred' }
  | { name: 'notes' }
  | { name: 'playlists' }
  | { name: 'playlist'; playlistId: string }
  | { name: 'queue' }
  | { name: 'history' }
  | { name: 'stats' }
  | { name: 'downloads' }
  | { name: 'settings' }

export type ToastLevel = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  level: ToastLevel
  message: string
}

interface AppContextValue {
  snapshot: LibrarySnapshot | null
  settings: Settings
  view: View
  canBack: boolean
  navigate: (view: View) => void
  back: () => void
  toasts: Toast[]
  toast: (level: ToastLevel, message: string) => void
  dismissToast: (id: number) => void
  refreshing: boolean
  setRefreshing: (value: boolean) => void
  notifyError: (error: unknown) => void
  downloadProgress: Record<string, { received: number; total: number }>
  pending: boolean
  runTask: <T>(task: () => Promise<T>, options?: { successToast?: string; silentError?: boolean }) => Promise<T | undefined>
}

const FALLBACK_SETTINGS: Settings = {
  locale: 'zh-CN',
  theme: 'dark',
  accent: '#6c8cff',
  fontScale: 1,
  density: 'comfortable',
  skipBackSec: 15,
  skipForwardSec: 30,
  playbackRate: 1,
  volume: 0.9,
  muted: false,
  downloadDir: '',
  maxConcurrentDownloads: 2,
  autoDownloadNew: false,
  autoArchivePlayed: true,
  autoContinueNext: true,
  crossfadeSec: 0,
  eqPreset: 'flat',
  eqBands: [0, 0, 0, 0, 0],
  downloadSpeedLimitKbps: 0,
  voiceEnhance: false,
  skipSilence: false,
  skipSilenceThresholdDb: -38,
  skipSilenceMinSec: 1,
  refreshIntervalMin: 0,
  notifications: true,
  notificationSound: false,
  closeToTray: true,
  autoBackup: true,
  globalShortcuts: false,
  searchCountry: 'auto',
  episodeSortDesc: true,
  librarySort: 'recent',
  autoDeletePlayed: false,
  keepLatestDownloads: 0,
  maxDownloadStorageMB: 0,
  downloadScheduleEnabled: false,
  downloadScheduleStartHour: 23,
  downloadScheduleEndHour: 7,
  downloadScheduleRequireCharging: false
}

const AppContext = createContext<AppContextValue | null>(null)

/** 允许通过 ?view= 深链/自动化截图直接打开某个视图（REQ-09-002 的调试辅助）。 */
function initialView(): View {
  try {
    const params = new URLSearchParams(window.location.search)
    const name = params.get('view')
    switch (name) {
      case 'search':
        return { name: 'search' }
      case 'discover':
        return { name: 'discover' }
      case 'starred':
        return { name: 'starred' }
      case 'notes':
        return { name: 'notes' }
      case 'playlists':
        return { name: 'playlists' }
      case 'playlist': {
        const playlistId = params.get('playlistId')
        return playlistId === 'first' || playlistId === null
          ? { name: 'playlist', playlistId: 'first' }
          : { name: 'playlist', playlistId }
      }
      case 'queue':
        return { name: 'queue' }
      case 'history':
        return { name: 'history' }
      case 'stats':
        return { name: 'stats' }
      case 'downloads':
        return { name: 'downloads' }
      case 'settings':
        return { name: 'settings' }
      case 'player': {
        const episodeId = params.get('episodeId')
        return episodeId ? { name: 'player', episodeId } : { name: 'library' }
      }
      case 'podcast': {
        const podcastId = params.get('podcastId')
        return podcastId ? { name: 'podcast', podcastId } : { name: 'library' }
      }
      default:
        return { name: 'library' }
    }
  } catch {
    return { name: 'library' }
  }
}

export function AppProvider({ children }: { children: ReactNode }): JSX.Element {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null)
  const [viewStack, setViewStack] = useState<View[]>(() => [initialView()])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [pending, setPending] = useState(false)
  const [downloadProgress, setDownloadProgress] = useState<Record<string, { received: number; total: number }>>({})
  const toastIdRef = useRef(1)
  const settings = snapshot?.settings ?? FALLBACK_SETTINGS

  /* ---------------- 快照 ---------------- */
  useEffect(() => {
    let disposed = false
    void api
      .getSnapshot()
      .then((value) => {
        if (!disposed) setSnapshot(value)
      })
      .catch((error) => console.error('[app] 读取快照失败', error))
    const off = api.onSnapshot((value) => setSnapshot(value))
    return () => {
      disposed = true
      off()
    }
  }, [])

  /* ---------------- 事件 ---------------- */
  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback((level: ToastLevel, message: string) => {
    const id = toastIdRef.current
    toastIdRef.current += 1
    setToasts((current) => [...current.slice(-3), { id, level, message }])
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id))
    }, level === 'error' ? 6500 : 4000)
  }, [])

  const notifyError = useCallback(
    (error: unknown) => {
      toast('error', errorText(error))
    },
    [toast]
  )

  useEffect(() => {
    const off = api.onEvent((event: AppEvent) => {
      if (event.type === 'toast') {
        toast(event.level, event.message)
      } else if (event.type === 'download-progress') {
        setDownloadProgress((current) => ({
          ...current,
          [event.episodeId]: { received: event.received, total: event.total }
        }))
      }
    })
    return off
  }, [toast])

  /* ---------------- 主题与字号 ---------------- */
  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const theme = settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : settings.theme
      root.dataset.theme = theme
      root.style.setProperty('--accent', settings.accent)
      root.style.setProperty('--font-scale', String(settings.fontScale))
      root.dataset.density = settings.density
      root.lang = settings.locale
    }
    apply()
    if (settings.theme === 'system') {
      media.addEventListener('change', apply)
      return () => media.removeEventListener('change', apply)
    }
    return undefined
  }, [settings.theme, settings.accent, settings.fontScale, settings.density, settings.locale])

  /* ---------------- 导航 ---------------- */
  const navigate = useCallback((next: View) => {
    setViewStack((stack) => {
      const top = stack[stack.length - 1]
      if (top && isSameView(top, next)) return stack
      return [...stack, next]
    })
  }, [])

  const back = useCallback(() => {
    setViewStack((stack) => (stack.length > 1 ? stack.slice(0, -1) : stack))
  }, [])

  const runTask = useCallback(
    async <T,>(task: () => Promise<T>, options: { successToast?: string; silentError?: boolean } = {}): Promise<T | undefined> => {
      setPending(true)
      try {
        const result = await task()
        if (options.successToast) toast('success', options.successToast)
        return result
      } catch (error) {
        if (!options.silentError) notifyError(error)
        return undefined
      } finally {
        setPending(false)
      }
    },
    [notifyError, toast]
  )

  const value = useMemo<AppContextValue>(
    () => ({
      snapshot,
      settings,
      view: viewStack[viewStack.length - 1],
      canBack: viewStack.length > 1,
      navigate,
      back,
      toasts,
      toast,
      dismissToast,
      refreshing,
      setRefreshing,
      notifyError,
      downloadProgress,
      pending,
      runTask
    }),
    [
      snapshot,
      settings,
      viewStack,
      navigate,
      back,
      toasts,
      toast,
      dismissToast,
      refreshing,
      notifyError,
      downloadProgress,
      pending,
      runTask
    ]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp 必须在 AppProvider 内使用')
  return context
}

function isSameView(a: View, b: View): boolean {
  if (a.name !== b.name) return false
  if (a.name === 'podcast' && b.name === 'podcast') return a.podcastId === b.podcastId
  return true
}
