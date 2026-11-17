import { useMemo, useState } from 'react'
import type { Episode } from '@shared/contracts'
import { formatDuration } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

/** 播放队列（REQ-03-005 / 03-006）：支持拖拽排序、移除、清空。 */
export function QueueView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [confirmClear, setConfirmClear] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  const queueEpisodes = useMemo<Episode[]>(() => {
    const episodes = app.snapshot?.episodes ?? []
    return (app.snapshot?.queue ?? [])
      .map((ref) => episodes.find((episode) => episode.id === ref.episodeId))
      .filter((episode): episode is Episode => Boolean(episode))
  }, [app.snapshot?.episodes, app.snapshot?.queue])

  const current = player.currentEpisode
  const podcastById = useMemo(() => {
    const map = new Map<string, string>()
    for (const podcast of app.snapshot?.podcasts ?? []) map.set(podcast.id, podcast.title)
    return map
  }, [app.snapshot?.podcasts])

  const move = async (episodeId: string, toIndex: number): Promise<void> => {
    if (toIndex < 0 || toIndex >= queueEpisodes.length) return
    await app.runTask(() => api.queue.move({ episodeId, toIndex }), { silentError: true })
  }

  const remove = async (episodeId: string): Promise<void> => {
    await app.runTask(() => api.queue.remove({ episodeId }), { silentError: true })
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
            {queueEpisodes.length > 0 ? t('queue.count', { n: queueEpisodes.length }) : t('queue.empty')}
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
          <button className="ghost-button" disabled={queueEpisodes.length === 0} onClick={() => setConfirmClear(true)}>
            <Icon name="trash" size={16} />
            {t('queue.clear')}
          </button>
        </div>
      </header>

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

      {queueEpisodes.length === 0 ? (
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
            {queueEpisodes.map((episode, index) => (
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
                  <button className="icon-button" onClick={() => void move(episode.id, index - 1)} disabled={index === 0} title={t('queue.moveUp')}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="m6 15 6-6 6 6" />
                    </svg>
                  </button>
                  <button
                    className="icon-button"
                    onClick={() => void move(episode.id, index + 1)}
                    disabled={index === queueEpisodes.length - 1}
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
            ))}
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
