import { useApp, type View } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { Icon, type IconName } from './Icons'

interface NavItem {
  key: View['name']
  view: View
  icon: IconName
  labelKey: string
}

const NAV_ITEMS: NavItem[] = [
  { key: 'library', view: { name: 'library' }, icon: 'library', labelKey: 'nav.library' },
  { key: 'search', view: { name: 'search' }, icon: 'search', labelKey: 'nav.search' },
  { key: 'discover', view: { name: 'discover' }, icon: 'discover', labelKey: 'nav.discover' },
  { key: 'starred', view: { name: 'starred' }, icon: 'star-filled', labelKey: 'nav.starred' },
  { key: 'notes', view: { name: 'notes' }, icon: 'note', labelKey: 'nav.notes' },
  { key: 'playlists', view: { name: 'playlists' }, icon: 'playlist', labelKey: 'nav.playlists' },
  { key: 'queue', view: { name: 'queue' }, icon: 'queue', labelKey: 'nav.queue' },
  { key: 'downloads', view: { name: 'downloads' }, icon: 'downloads', labelKey: 'nav.downloads' },
  { key: 'history', view: { name: 'history' }, icon: 'history', labelKey: 'nav.history' },
  { key: 'stats', view: { name: 'stats' }, icon: 'chart', labelKey: 'nav.stats' },
  { key: 'settings', view: { name: 'settings' }, icon: 'settings', labelKey: 'nav.settings' }
]

export function Sidebar(): JSX.Element {
  const { view, navigate, snapshot } = useApp()
  const { t } = useI18n()

  const activeKey: View['name'] = view.name === 'podcast' ? 'library' : view.name
  const queueCount = snapshot?.queue.length ?? 0
  const starredCount = snapshot?.episodes.filter((episode) => episode.starred).length ?? 0
  const downloadingCount =
    snapshot?.episodes.filter((episode) => episode.download.state === 'downloading' || episode.download.state === 'queued').length ?? 0

  return (
    <nav className="sidebar" aria-label={t('sidebar.nav')}>
      <ul className="nav-list">
        {NAV_ITEMS.map((item) => {
          const badge =
            item.key === 'queue' ? queueCount : item.key === 'downloads' ? downloadingCount : item.key === 'starred' ? starredCount : 0
          return (
            <li key={item.key}>
              <button
                className={`nav-item ${activeKey === item.key ? 'active' : ''}`}
                onClick={() => navigate(item.view)}
                aria-current={activeKey === item.key ? 'page' : undefined}
              >
                <Icon name={item.icon} size={19} />
                <span className="nav-label">{t(item.labelKey)}</span>
                {badge > 0 ? <span className="nav-badge">{badge > 99 ? '99+' : badge}</span> : null}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="sidebar-footer">
        <div className="sidebar-note">
          {snapshot
            ? t('sidebar.summary', { p: snapshot.stats.podcastCount, e: snapshot.stats.episodeCount })
            : ''}
        </div>
        <div className="sidebar-note subtle">{t('sidebar.privacy')}</div>
      </div>
    </nav>
  )
}
