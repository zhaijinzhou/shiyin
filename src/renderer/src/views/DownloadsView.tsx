import { useMemo, useState } from 'react'
import type { Episode } from '@shared/contracts'
import { formatBytes, formatDuration } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

/** 下载与离线（REQ-05-001 ~ 05-008 / 05-011）。 */
export function DownloadsView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [confirmCleanup, setConfirmCleanup] = useState(false)
  const snapshot = app.snapshot

  const buckets = useMemo(() => {
    const episodes = snapshot?.episodes ?? []
    return {
      downloading: episodes.filter((episode) => episode.download.state === 'downloading' || episode.download.state === 'queued'),
      completed: episodes.filter((episode) => episode.download.state === 'done'),
      failed: episodes.filter((episode) => episode.download.state === 'error')
    }
  }, [snapshot?.episodes])

  const podcastTitle = useMemo(() => {
    const map = new Map<string, string>()
    for (const podcast of snapshot?.podcasts ?? []) map.set(podcast.id, podcast.title)
    return map
  }, [snapshot?.podcasts])

  const pickDirectory = async (): Promise<void> => {
    await app.runTask(() => api.download.pickDirectory(), { silentError: true })
  }

  const cleanup = async (): Promise<void> => {
    setConfirmCleanup(false)
    const ids = buckets.completed.map((episode) => episode.id)
    for (const episodeId of ids) {
      await api.download.remove({ episodeId }).catch(() => undefined)
    }
    app.toast('success', t('toast.cleared'))
  }

  const renderRow = (episode: Episode, kind: 'downloading' | 'completed' | 'failed'): JSX.Element => {
    const live = app.downloadProgress[episode.id]
    const received = live?.received ?? episode.download.bytes
    const total = live?.total ?? episode.download.totalBytes
    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
    return (
      <div key={episode.id} className="download-row">
        <CoverImage src={episode.imageUrl} alt={episode.title} size={44} radius={9} />
        <div className="download-row-body">
          <button className="download-row-title" onClick={() => player.playEpisode(episode.id)}>
            {episode.title}
          </button>
          <div className="muted small">
            {podcastTitle.get(episode.podcastId) ?? ''} · {formatDuration(episode.durationSec)}
            {kind === 'completed' ? ` · ${formatBytes(episode.download.bytes)}` : ''}
            {kind === 'failed' && episode.download.error ? ` · ${episode.download.error}` : ''}
          </div>
          {kind === 'downloading' ? (
            <div className="episode-progress">
              <span className="episode-progress-fill" style={{ width: `${percent}%` }} />
            </div>
          ) : null}
        </div>
        <div className="download-row-actions">
          {kind === 'downloading' ? (
            <>
              <span className="muted small">{episode.download.state === 'queued' ? t('downloads.queued') : `${percent}%`}</span>
              <button className="icon-button" onClick={() => void app.runTask(() => api.download.cancel({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="close" size={15} />
              </button>
            </>
          ) : kind === 'completed' ? (
            <>
              <button className="icon-button" onClick={() => void app.runTask(() => api.download.openFolder({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="folder" size={16} />
              </button>
              <button className="icon-button" onClick={() => void app.runTask(() => api.download.remove({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="trash" size={16} />
              </button>
            </>
          ) : (
            <>
              <button className="icon-button" onClick={() => void app.runTask(() => api.download.start({ episodeIds: [episode.id] }), { silentError: true })}>
                <Icon name="refresh" size={16} />
              </button>
              <button className="icon-button" onClick={() => void app.runTask(() => api.download.remove({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="trash" size={16} />
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="view downloads-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('downloads.title')}</h1>
          <p className="view-subtitle">{snapshot?.paths.downloadDir ?? ''}</p>
        </div>
        <div className="header-actions">
          <button className="ghost-button" onClick={() => void pickDirectory()}>
            <Icon name="folder" size={16} />
            {t('downloads.pickDir')}
          </button>
          <button className="ghost-button" disabled={buckets.completed.length === 0} onClick={() => setConfirmCleanup(true)}>
            <Icon name="trash" size={16} />
            {t('downloads.cleanup')}
          </button>
        </div>
      </header>

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-value">{buckets.completed.length}</span>
          <span className="stat-label">{t('downloads.downloadedEpisodes')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{formatBytes(snapshot?.stats.storageBytes ?? 0)}</span>
          <span className="stat-label">{t('downloads.usage')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{buckets.downloading.length}</span>
          <span className="stat-label">{t('downloads.downloading')}</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{buckets.failed.length}</span>
          <span className="stat-label">{t('downloads.failed')}</span>
        </div>
      </div>

      {buckets.downloading.length === 0 && buckets.completed.length === 0 && buckets.failed.length === 0 ? (
        <div className="empty-state">
          <Icon name="downloads" size={40} />
          <p>{t('downloads.empty')}</p>
        </div>
      ) : null}

      {buckets.downloading.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('downloads.downloading')}</h2>
          </div>
          {buckets.downloading.map((episode) => renderRow(episode, 'downloading'))}
        </section>
      ) : null}

      {buckets.completed.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('downloads.completed')}</h2>
          </div>
          {buckets.completed.map((episode) => renderRow(episode, 'completed'))}
        </section>
      ) : null}

      {buckets.failed.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('downloads.failed')}</h2>
          </div>
          {buckets.failed.map((episode) => renderRow(episode, 'failed'))}
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmCleanup}
        title={t('downloads.cleanup')}
        message={t('downloads.cleanupConfirm')}
        danger
        confirmLabel={t('downloads.cleanup')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void cleanup()}
        onCancel={() => setConfirmCleanup(false)}
      />
    </div>
  )
}
