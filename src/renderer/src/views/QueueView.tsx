import { useMemo, useState } from 'react'
import type { Episode, QueueRef } from '@shared/contracts'
import { formatDuration } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

type QueueItem = { available: true; ref: QueueRef; episode: Episode } | { available: false; ref: QueueRef }

/** 播放队列（REQ-03-005 / 03-006 / KI-013）：支持拖拽排序、移除、清空与不可用项显式标注/清理。 */
export function QueueView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [confirmClear, setConfirmClear] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  const queueItems = useMemo<QueueItem[]>(() => {
    const episodesById = new Map<string, Episode>()
    for (const episode of app.snapshot?.episodes ?? []) episodesById.set(episode.id, episode)
    return (app.snapshot?.queue ?? []).map((ref) => {
      const episode = episodesById.get(ref.episodeId)
      return episode ? { available: true, ref, episode } : { available: false, ref }
    })
  }, [app.snapshot?.episodes, app.snapshot?.queue])

  const queueEpisodes = useMemo<Episode[]>(
    () => queueItems.filter((item): item is { available: true; ref: QueueRef; episode: Episode } => item.available).map((item) => item.episode),
    [queueItems]
  )
  const unavailableRefs = useMemo<QueueRef[]>(
    () => queueItems.filter((item) => !item.available).map((item) => item.ref),
    [queueItems]
  )

  const current = player.currentEpisode
  const podcastById = useMemo(() => {
    const map = new Map<string, string>()
    for (const podcast of app.snapshot?.podcasts ?? []) map.set(podcast.id, podcast.title)
    return map
  }, [app.snapshot?.podcasts])

  const move = async (episodeId: string, toIndex: number): Promise<void> => {
    if (toIndex < 0 || toIndex >= queueItems.length) return
    await app.runTask(() => api.queue.move({ episodeId, toIndex }), { silentError: true })
  }

  const remove = async (episodeId: string): Promise<void> => {
    await app.runTask(() => api.queue.remove({ episodeId }), { silentError: true })
  }

  const cleanUnavailable = async (): Promise<void> => {
    for (const ref of unavailableRefs) {
      await app.runTask(() => api.queue.remove({ episodeId: ref.episodeId }), { silentError: true })
    }
  }

  const clear = async (): Promise<void> => {
    setConfirmClear(false)
    await app.runTask(() => api.queue.clear(), { silentError: true })
  }

  return (
    <div className="view queue-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('queue.title')}</h1>
          <p className="view-subtitle">
            {queueItems.length > 0 ? t('queue.count', { n: queueEpisodes.length }) : t('queue.empty')}
          </p>
        </div>
        <div className="header-actions">
          <button
            className="primary-button"
            disabled={queueEpisodes.length === 0}
            onClick={() => {
              const first = queueEpisodes[0]
              if (first) player.playEpisode(first.id)
            }}
          >
            <Icon name="play" size={16} />
            {t('queue.playAll')}
          </button>
          <button className="ghost-button" disabled={queueItems.length === 0} onClick={() => setConfirmClear(true)}>
            <Icon name="trash" size={16} />
            {t('queue.clear')}
          </button>
        </div>
      </header>

      {unavailableRefs.length > 0 ? (
        <div className="queue-unavailable-banner" role="status">
          <span>{t('queue.unavailableBanner', { n: unavailableRefs.length })}</span>
          <button className="ghost-button small" onClick={() => void cleanUnavailable()}>
            {t('queue.cleanUnavailable')}
          </button>
        </div>
      ) : null}

      {current ? (
        <section className="queue-current">
          <div className="section-head">
            <h2 className="section-title">{t('queue.nowPlaying')}</h2>
          </div>
          <div className="queue-row current">
            <button
              className="episode-play-button is-playing"
              onClick={() => player.toggle()}
              aria-label={player.status.playing ? t('common.pause') : t('common.play')}
            >
              <Icon name={player.status.playing ? 'pause' : 'play'} size={17} />
            </button>
            <CoverImage src={current.imageUrl} alt={current.title} size={46} radius={9} />
            <div className="queue-row-body">
              <div className="queue-row-title">{current.title}</div>
              <div className="muted small">{podcastById.get(current.podcastId) ?? ''}</div>
            </div>
            <span className="muted small">
              {formatDuration(player.status.position)} / {formatDuration(player.status.duration || current.durationSec)}
            </span>
          </div>
        </section>
      ) : null}

      {queueItems.length === 0 ? (
        <div className="empty-state">
          <Icon name="queue" size={40} />
          <p>{t('queue.empty')}</p>
          <button className="ghost-button" onClick={() => app.navigate({ name: 'library' })}>
            {t('nav.library')}
          </button>
        </div>
      ) : (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('queue.upNext')}</h2>
            <span className="muted small">{t('queue.dragHint')}</span>
          </div>
          <div className="queue-list">
            {queueItems.map((item, index) => {
              if (!item.available) {
                return (
                  <div key={item.ref.episodeId} className="queue-row is-unavailable">
                    <span className="queue-index">{index + 1}</span>
                    <div className="queue-row-body">
                      <div className="queue-row-title">{t('queue.unavailableTitle')}</div>
                      <div className="muted small">{t('queue.unavailableHint')}</div>
                    </div>
                    <div className="queue-row-actions">
                      <button
                        className="icon-button"
                        onClick={() => void remove(item.ref.episodeId)}
                        title={t('queue.remove')}
                        aria-label={t('queue.remove')}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  </div>
                )
              }
              const { episode } = item
              return (
                <div
                  key={episode.id}
                  className={`queue-row ${dragId === episode.id ? 'dragging' : ''} ${dragOverIndex === index ? 'drag-over' : ''}`}
                  draggable
                  onDragStart={(event) => {
                    setDragId(episode.id)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDragOverIndex(index)
                  }}
                  onDragLeave={() => setDragOverIndex((value) => (value === index ? null : value))}
                  onDrop={(event) => {
                    event.preventDefault()
                    setDragOverIndex(null)
                    if (dragId && dragId !== episode.id) void move(dragId, index)
                    setDragId(null)
                  }}
                  onDragEnd={() => {
                    setDragId(null)
                    setDragOverIndex(null)
                  }}
                >
                  <span className="queue-index">{index + 1}</span>
                  <CoverImage src={episode.imageUrl} alt={episode.title} size={46} radius={9} />
                  <div className="queue-row-body">
                    <button className="queue-row-title" onClick={() => player.playEpisode(episode.id)}>
                      {episode.title}
                    </button>
                    <div className="muted small">
                      {podcastById.get(episode.podcastId) ?? ''} · {formatDuration(episode.durationSec)}
                    </div>
                  </div>
                  <div className="queue-row-actions">
                    <button
                      className="icon-button"
                      onClick={() => void move(episode.id, index - 1)}
                      disabled={index === 0}
                      title={t('queue.moveUp')}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="m6 15 6-6 6 6" />
                      </svg>
                    </button>
                    <button
                      className="icon-button"
                      onClick={() => void move(episode.id, index + 1)}
                      disabled={index === queueItems.length - 1}
                      title={t('queue.moveDown')}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </button>
                    <button className="icon-button" onClick={() => player.playEpisode(episode.id)} title={t('common.play')}>
                      <Icon name="play" size={15} />
                    </button>
                    <button className="icon-button" onClick={() => void remove(episode.id)} title={t('queue.remove')}>
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={confirmClear}
        title={t('queue.clear')}
        message={t('queue.clearMessage')}
        danger
        confirmLabel={t('queue.clear')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void clear()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
