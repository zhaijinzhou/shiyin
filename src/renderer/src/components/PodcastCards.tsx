import type { CatalogPodcast, Podcast } from '@shared/contracts'
import { useI18n } from '../hooks/useI18n'
import { CoverImage } from './CoverImage'
import { Icon } from './Icons'

/** 订阅库卡片（REQ-02-008）：显示未听数量与最近更新。 */
export function PodcastCard({
  podcast,
  unplayedCount,
  onOpen
}: {
  podcast: Podcast
  unplayedCount: number
  onOpen: () => void
}): JSX.Element {
  const { t } = useI18n()
  return (
    <button className="podcast-card" onClick={onOpen} title={podcast.title}>
      <CoverImage src={podcast.imageUrl} alt={podcast.title} size={96} radius={14} className="podcast-card-cover" />
      <div className="podcast-card-body">
        <div className="podcast-card-title">{podcast.title}</div>
        <div className="podcast-card-author">{podcast.author || '—'}</div>
        <div className="podcast-card-meta">
          {unplayedCount > 0 ? (
            <span className="badge badge-accent">{t('common.unplayedBadge', { n: unplayedCount })}</span>
          ) : (
            <span className="badge">{t('common.allPlayed')}</span>
          )}
          {podcast.lastError ? (
            <span className="badge badge-warn" title={podcast.lastError}>
              {t('common.refreshFailed')}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  )
}

/** 目录搜索结果卡片（REQ-01-001）。 */
export function CatalogCard({
  item,
  subscribed,
  busy,
  onOpen,
  onSubscribe
}: {
  item: CatalogPodcast
  subscribed: boolean
  busy: boolean
  onOpen: () => void
  onSubscribe: () => void
}): JSX.Element {
  const { t } = useI18n()
  return (
    <div className="catalog-card">
      <button className="catalog-card-main" onClick={onOpen}>
        <CoverImage src={item.imageUrl} alt={item.title} size={84} radius={12} />
        <div className="catalog-card-body">
          <div className="catalog-card-title">{item.title}</div>
          <div className="catalog-card-author">{item.author || '—'}</div>
          <div className="catalog-card-meta">
            {item.genres.slice(0, 2).map((genre) => (
              <span key={genre} className="chip chip-static">
                {genre}
              </span>
            ))}
            {item.trackCount > 0 ? <span className="meta-text">{t('podcast.episodeCount', { n: item.trackCount })}</span> : null}
            {(item.sources ?? []).slice(0, 2).map((source) => (
              <span key={source} className="chip chip-static catalog-source">
                {t(`catalog.source.${source}`)}
              </span>
            ))}
          </div>
        </div>
      </button>
      <button
        className={`subscribe-button ${subscribed ? 'subscribed' : ''}`}
        onClick={onSubscribe}
        disabled={busy || subscribed}
      >
        <Icon name={subscribed ? 'check' : 'plus'} size={15} />
        {subscribed ? t('common.subscribed') : t('common.subscribe')}
      </button>
    </div>
  )
}
