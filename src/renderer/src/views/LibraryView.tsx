import { useMemo, useState } from 'react'
import type { Episode, Podcast, SortMode } from '@shared/contracts'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { PodcastCard } from '../components/PodcastCards'
import { CoverImage } from '../components/CoverImage'
import { Icon } from '../components/Icons'

const SORT_OPTIONS: Array<{ value: SortMode; labelKey: string }> = [
  { value: 'manual', labelKey: 'library.sort.manual' },
  { value: 'recent', labelKey: 'library.sort.recent' },
  { value: 'unplayed', labelKey: 'library.sort.unplayed' }
]

/** 订阅库（REQ-02-001 / 02-008 / 02-012）。 */
export function LibraryView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [refreshing, setRefreshing] = useState(false)
  const snapshot = app.snapshot

  const unplayedByPodcast = useMemo(() => {
    const map = new Map<string, number>()
    for (const episode of snapshot?.episodes ?? []) {
      if (episode.progress?.completed || episode.archived) continue
      map.set(episode.podcastId, (map.get(episode.podcastId) ?? 0) + 1)
    }
    return map
  }, [snapshot?.episodes])

  /** 「继续收听」：有进度且未听完的最近单集（REQ-03-012 断点续播的入口）。 */
  const continueEpisodes = useMemo<Episode[]>(() => {
    return (snapshot?.episodes ?? [])
      .filter((episode) => episode.progress && !episode.progress.completed && episode.progress.positionSec > 30)
      .sort((a, b) => (b.progress?.lastPlayedAt ?? 0) - (a.progress?.lastPlayedAt ?? 0))
      .slice(0, 6)
  }, [snapshot?.episodes])

  const podcastTitleById = useMemo(() => {
    const map = new Map<string, string>()
    for (const podcast of snapshot?.podcasts ?? []) map.set(podcast.id, podcast.title)
    return map
  }, [snapshot?.podcasts])

  const podcasts = useMemo<Podcast[]>(() => {
    const list = [...(snapshot?.podcasts ?? [])]
    const mode = snapshot?.settings.librarySort ?? 'recent'
    if (mode === 'recent') list.sort((a, b) => b.lastEpisodeAt - a.lastEpisodeAt)
    else if (mode === 'unplayed') {
      list.sort((a, b) => (unplayedByPodcast.get(b.id) ?? 0) - (unplayedByPodcast.get(a.id) ?? 0))
    } else list.sort((a, b) => a.sortIndex - b.sortIndex)
    return list
  }, [snapshot?.podcasts, snapshot?.settings.librarySort, unplayedByPodcast])

  const refreshAll = async (): Promise<void> => {
    setRefreshing(true)
    const result = await app.runTask(() => api.feed.refresh(undefined), { silentError: true })
    setRefreshing(false)
    if (!result) return
    if (result.failed.length > 0) {
      app.toast('error', t('toast.refreshFailed', { n: result.failed.length }))
    } else {
      app.toast('success', t('toast.refreshed', { n: result.newEpisodes }))
    }
  }

  return (
    <div className="view library-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('library.title')}</h1>
          <p className="view-subtitle">
            {podcasts.length > 0
              ? t('sidebar.summary', { p: podcasts.length, e: snapshot?.stats.episodeCount ?? 0 })
              : t('app.tagline')}
          </p>
        </div>
        <div className="header-actions">
          <label className="select-wrap" title={t('library.title')}>
            <span className="select-label">{t('common.sort')}</span>
            <select
              value={snapshot?.settings.librarySort ?? 'recent'}
              onChange={(event) =>
                void app.runTask(() => api.subscriptions.setSort(event.target.value as SortMode), { silentError: true })
              }
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <button className="ghost-button" onClick={() => void refreshAll()} disabled={refreshing || podcasts.length === 0}>
            <Icon name="refresh" size={16} className={refreshing ? 'spin' : ''} />
            {refreshing ? t('library.refreshing') : t('library.refreshAll')}
          </button>
          <button className="primary-button" onClick={() => app.navigate({ name: 'discover' })}>
            <Icon name="plus" size={16} />
            {t('nav.discover')}
          </button>
        </div>
      </header>

      {continueEpisodes.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('library.continueTitle')}</h2>
            <span className="muted small">{t('library.continueHint')}</span>
          </div>
          <div className="continue-grid">
            {continueEpisodes.map((episode) => {
              const duration = episode.progress?.durationSec || episode.durationSec
              const percent = duration > 0 ? Math.min(100, ((episode.progress?.positionSec ?? 0) / duration) * 100) : 0
              return (
                <div key={episode.id} className="continue-card">
                  <CoverImage src={episode.imageUrl} alt={episode.title} size={54} radius={10} />
                  <div className="continue-body">
                    <button className="continue-title" onClick={() => player.playEpisode(episode.id)} title={episode.title}>
                      {episode.title}
                    </button>
                    <span className="muted small">{podcastTitleById.get(episode.podcastId) ?? ''}</span>
                    <div className="episode-progress">
                      <span className="episode-progress-fill" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                  <button className="episode-play-button" onClick={() => player.playEpisode(episode.id)} aria-label={t('common.play')}>
                    <Icon name="play" size={15} />
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {podcasts.length === 0 ? (
        <div className="empty-state">
          <Icon name="library" size={40} />
          <p>{t('library.empty')}</p>
          <button className="primary-button" onClick={() => app.navigate({ name: 'discover' })}>
            {t('library.emptyCta')}
          </button>
        </div>
      ) : (
        <div className="podcast-grid">
          {podcasts.map((podcast) => (
            <PodcastCard
              key={podcast.id}
              podcast={podcast}
              unplayedCount={unplayedByPodcast.get(podcast.id) ?? 0}
              onOpen={() => app.navigate({ name: 'podcast', podcastId: podcast.id })}
            />
          ))}
        </div>
      )}
    </div>
  )
}
