import { useMemo } from 'react'
import type { Episode, Podcast } from '@shared/contracts'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { EpisodeRow } from '../components/EpisodeRow'
import { Icon } from '../components/Icons'

/**
 * 收藏列表（REQ-02-009 AC-2）。
 *
 * 关键点：取消订阅后，带收藏/进度的单集记录会保留为「孤儿单集」，
 * 仍然出现在这里并标注来源节目已取消订阅；重新订阅同一 feed 后状态自动恢复。
 */
export function StarredView(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()

  const podcasts = useMemo(() => {
    const map = new Map<string, Podcast>()
    for (const podcast of app.snapshot?.podcasts ?? []) map.set(podcast.id, podcast)
    return map
  }, [app.snapshot?.podcasts])

  const starred = useMemo<Episode[]>(() => {
    return (app.snapshot?.episodes ?? [])
      .filter((episode) => episode.starred)
      .sort((a, b) => (b.progress?.lastPlayedAt ?? b.pubDate) - (a.progress?.lastPlayedAt ?? a.pubDate))
  }, [app.snapshot?.episodes])

  return (
    <div className="view starred-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('starred.title')}</h1>
          <p className="view-subtitle">
            {starred.length > 0 ? t('starred.count', { n: starred.length }) : t('starred.empty')}
          </p>
        </div>
      </header>

      {starred.length === 0 ? (
        <div className="empty-state">
          <Icon name="star" size={40} />
          <p>{t('starred.empty')}</p>
          <button className="ghost-button" onClick={() => app.navigate({ name: 'library' })}>
            {t('nav.library')}
          </button>
        </div>
      ) : (
        <div className="episode-list">
          {starred.map((episode) => {
            const podcast = podcasts.get(episode.podcastId)
            return (
              <EpisodeRow
                key={episode.id}
                episode={episode}
                podcast={podcast}
                showPodcast={Boolean(podcast)}
                sourceLabel={podcast ? undefined : t('starred.orphan')}
                onOpenPodcast={podcast ? () => app.navigate({ name: 'podcast', podcastId: podcast.id }) : undefined}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
