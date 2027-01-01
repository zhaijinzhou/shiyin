import { Suspense, lazy, useEffect } from 'react'
import { AppProvider, useApp } from './state/AppProvider'
import { PlayerProvider } from './state/PlayerProvider'
import { useI18n } from './hooks/useI18n'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './components/Sidebar'
import { PlayerBar } from './components/PlayerBar'
import { ToastHost } from './components/ToastHost'
import { TranscriptHost } from './components/TranscriptHost'
import { NoteHost } from './components/NoteHost'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Icon } from './components/Icons'
import { DiscoverView } from './views/DiscoverView'
import { SearchView } from './views/SearchView'
import { LibraryView } from './views/LibraryView'
import { PodcastView } from './views/PodcastView'
import { PlayerView } from './views/PlayerView'
import { StarredView } from './views/StarredView'
import { NotesView } from './views/NotesView'
import { StatsView } from './views/StatsView'
import { PlaylistsView } from './views/PlaylistsView'
import { PlaylistView } from './views/PlaylistView'
import { QueueView } from './views/QueueView'
import { HistoryView } from './views/HistoryView'
import { DownloadsView } from './views/DownloadsView'
import { SettingsView } from './views/SettingsView'

const LazyTestBridge = lazy(() => import('./state/TestBridge').then((mod) => ({ default: mod.TestBridge })))
const IS_TEST_BRIDGE_ENABLED =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('test') === '1'

/** 渲染进程根组件：状态 Provider → 外壳布局 → 视图路由。 */
export default function App(): JSX.Element {
  return (
    <AppProvider>
      <PlayerProvider>
        {IS_TEST_BRIDGE_ENABLED ? (
          <Suspense fallback={null}>
            <LazyTestBridge />
          </Suspense>
        ) : null}
        <Shell />
      </PlayerProvider>
    </AppProvider>
  )
}

function closeOpenMenus(event: PointerEvent): void {
  const target = event.target as Node | null
  for (const element of Array.from(document.querySelectorAll('details.menu[open]'))) {
    if (target && element.contains(target)) continue
    ;(element as HTMLDetailsElement).open = false
  }
}

function Shell(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()

  // 点击菜单以外的任意位置时收起所有 <details> 菜单（单集更多、播放条等）
  useEffect(() => {
    document.addEventListener('pointerdown', closeOpenMenus)
    return () => document.removeEventListener('pointerdown', closeOpenMenus)
  }, [])

  if (!app.snapshot) {
    return (
      <div className="app-shell booting">
        <div className="splash">
          <span className="splash-mark">
            <Icon name="wave" size={26} />
          </span>
          <h1>{t('app.name')}</h1>
          <p>{t('app.loading')}</p>
          <div className="spinner" />
        </div>
      </div>
    )
  }

  const locale = app.settings.locale
  const routeKey =
    app.view.name === 'podcast'
      ? `podcast:${app.view.podcastId}`
      : app.view.name === 'player'
        ? `player:${app.view.episodeId}`
        : app.view.name === 'playlist'
          ? `playlist:${app.view.playlistId}`
          : app.view.name

  return (
    <div className="app-shell">
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="app-content" id="main-content" tabIndex={0}>
          <ErrorBoundary
            locale={locale}
            resetKey={routeKey}
            onResetHome={() => app.navigate({ name: 'library' })}
          >
            <ViewRouter />
          </ErrorBoundary>
        </main>
      </div>
      <PlayerBar />
      <ErrorBoundary locale={locale} resetKey={routeKey} silentFallback>
        <TranscriptHost />
      </ErrorBoundary>
      <ErrorBoundary locale={locale} resetKey={routeKey} silentFallback>
        <NoteHost />
      </ErrorBoundary>
      <ToastHost />
    </div>
  )
}

function ViewRouter(): JSX.Element {
  const { view } = useApp()
  switch (view.name) {
    case 'search':
      return <SearchView />
    case 'discover':
      return <DiscoverView />
    case 'library':
      return <LibraryView />
    case 'podcast':
      return <PodcastView podcastId={view.podcastId} />
    case 'player':
      return <PlayerView episodeId={view.episodeId} />
    case 'starred':
      return <StarredView />
    case 'notes':
      return <NotesView />
    case 'stats':
      return <StatsView />
    case 'playlists':
      return <PlaylistsView />
    case 'playlist':
      return <PlaylistView playlistId={view.playlistId} />
    case 'queue':
      return <QueueView />
    case 'history':
      return <HistoryView />
    case 'downloads':
      return <DownloadsView />
    case 'settings':
      return <SettingsView />
    default:
      return <LibraryView />
  }
}
