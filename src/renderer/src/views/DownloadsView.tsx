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
  const [cleanPodcast, setCleanPodcast] = useState<{ podcastId: string; name: string; count: number; bytes: number } | null>(
    null
  )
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

  /** 按节目统计占用（REQ-05-007）。 */
  const byPodcast = useMemo(() => {
    const map = new Map<string, { count: number; bytes: number }>()
    for (const episode of buckets.completed) {
      const entry = map.get(episode.podcastId) ?? { count: 0, bytes: 0 }
      entry.count += 1
      entry.bytes += Math.max(0, episode.download.bytes)
      map.set(episode.podcastId, entry)
    }
    return [...map.entries()].sort((a, b) => b[1].bytes - a[1].bytes)
  }, [buckets.completed])

  const cleanupPodcastDownloads = async (podcastId: string): Promise<void> => {
    const target = cleanPodcast
    setCleanPodcast(null)
    if (!target) return
    const ids = buckets.completed.filter((episode) => episode.podcastId === podcastId).map((episode) => episode.id)
    for (const episodeId of ids) {
      await api.download.remove({ episodeId }).catch(() => undefined)
    }
    app.toast('success', t('downloads.cleanedPodcast', { name: target.name }))
  }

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

      {byPodcast.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('downloads.byPodcast')}</h2>
            <span className="muted small">{buckets.completed.length} 集 · {formatBytes(snapshot?.stats.storageBytes ?? 0)}</span>
          </div>
          <div className="download-list">
            {byPodcast.map(([podcastId, entry]) => (
              <div key={podcastId} className="download-row usage-row">
                <div className="usage-bar" style={{ width: `${Math.max(3, Math.round((entry.bytes / Math.max(1, snapshot?.stats.storageBytes ?? 1)) * 100))}%` }} />
                <div className="download-row-body">
                  <span className="download-row-title">{podcastTitle.get(podcastId) ?? podcastId}</span>
                  <div className="muted small">
                    {entry.count} 集 · {formatBytes(entry.bytes)}
                  </div>
                </div>
                <div className="download-row-actions">
                  <button
                    className="ghost-button small"
                    onClick={() =>
                      setCleanPodcast({
                        podcastId,
                        name: podcastTitle.get(podcastId) ?? podcastId,
                        count: entry.count,
                        bytes: entry.bytes
                      })
                    }
                  >
                    {t('downloads.cleanPodcast')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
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

      <ConfirmDialog
        open={cleanPodcast !== null}
        title={t('downloads.cleanPodcast')}
        message={t('downloads.cleanPodcastConfirm', {
          name: cleanPodcast?.name ?? '',
          n: cleanPodcast?.count ?? 0,
          size: formatBytes(cleanPodcast?.bytes ?? 0)
        })}
        danger
        confirmLabel={t('downloads.cleanPodcast')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void cleanupPodcastDownloads(cleanPodcast?.podcastId ?? '')}
        onCancel={() => setCleanPodcast(null)}
      />
    </div>
  )
}
