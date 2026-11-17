import { useEffect, useMemo, useState } from 'react'
import type { Episode, LocalImportPick, StorageReport } from '@shared/contracts'
import { LOCAL_IMPORT_PODCAST_ID } from '@shared/contracts'
import { formatBytes, formatDuration, formatRelativeDate } from '@shared/media'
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
  const [confirmOrphans, setConfirmOrphans] = useState(false)
  const [storageReport, setStorageReport] = useState<StorageReport | null>(null)
  const [cleanPodcast, setCleanPodcast] = useState<{ podcastId: string; name: string; count: number; bytes: number } | null>(
    null
  )
  const [importEntries, setImportEntries] = useState<Array<{ pick: LocalImportPick; title: string; coverUrl: string }> | null>(
    null
  )
  const [downloadsPaused, setDownloadsPaused] = useState(false)
  const [scheduleBlock, setScheduleBlock] = useState<{ enabled: boolean; allowed: boolean; reason: string }>({
    enabled: false,
    allowed: true,
    reason: 'disabled'
  })
  const snapshot = app.snapshot

  useEffect(() => {
    const refresh = (): void => {
      void api.download
        .status()
        .then((status) => {
          setDownloadsPaused(status.paused)
          setScheduleBlock(status.schedule)
        })
        .catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const togglePauseDownloads = async (): Promise<void> => {
    if (downloadsPaused) {
      await app.runTask(() => api.download.resume(), { silentError: true })
      setDownloadsPaused(false)
    } else {
      await app.runTask(() => api.download.pause(), { silentError: true })
      setDownloadsPaused(true)
    }
  }

  const buckets = useMemo(() => {
    const episodes = snapshot?.episodes ?? []
    return {
      downloading: episodes.filter((episode) => episode.download.state === 'downloading' || episode.download.state === 'queued'),
      paused: episodes.filter((episode) => episode.download.state === 'paused'),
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

  const loadStorage = async (): Promise<void> => {
    try {
      setStorageReport(await api.download.storageReport())
    } catch {
      setStorageReport(null)
    }
  }

  useEffect(() => {
    void loadStorage()
  }, [])

  const deleteStorageEntry = async (episodeId: string, title: string): Promise<void> => {
    const result = await app.runTask(() => api.download.deleteFiles({ episodeIds: [episodeId] }), {
      silentError: true
    })
    if (!result) return
    if (result.failed.length > 0) {
      app.toast('error', t('downloads.deleteFailed', { title, reason: result.failed[0].error ?? '' }))
    } else {
      app.toast('success', t('downloads.deletedEntry', { title }))
    }
    await loadStorage()
  }

  const deleteOrphanFiles = async (): Promise<void> => {
    setConfirmOrphans(false)
    const names = (storageReport?.orphans ?? []).map((orphan) => orphan.fileName)
    if (names.length === 0) return
    const result = await app.runTask(() => api.download.deleteOrphans({ fileNames: names }), {
      silentError: true
    })
    if (!result) return
    if (result.failed.length > 0) {
      app.toast('error', t('downloads.orphanDeleteFailed', { n: result.failed.length }))
    } else {
      app.toast('success', t('downloads.orphanDeleted', { n: result.deleted.length }))
    }
    await loadStorage()
  }

  const cleanupPodcastDownloads = async (podcastId: string): Promise<void> => {
    const target = cleanPodcast
    setCleanPodcast(null)
    if (!target) return
    const ids = buckets.completed.filter((episode) => episode.podcastId === podcastId).map((episode) => episode.id)
    const result = await app.runTask(() => api.download.deleteFiles({ episodeIds: ids }), { silentError: true })
    if (result && result.failed.length > 0) {
      app.toast('error', t('downloads.cleanupPartial', { n: result.failed.length }))
    } else {
      app.toast('success', t('downloads.cleanedPodcast', { name: target.name }))
    }
    await loadStorage()
  }

  const pickDirectory = async (): Promise<void> => {
    await app.runTask(() => api.download.pickDirectory(), { silentError: true })
  }

  const pickLocalAudio = async (): Promise<void> => {
    const picks = await app.runTask(() => api.localImport.pick(), { silentError: true })
    if (!picks || picks.length === 0) return
    setImportEntries(picks.map((pick) => ({ pick, title: pick.title, coverUrl: '' })))
  }

  const commitLocalImport = async (): Promise<void> => {
    const entries = importEntries
    if (!entries || entries.length === 0) return
    const result = await app.runTask(
      () =>
        api.localImport.commit({
          entries: entries.map((entry) => ({ path: entry.pick.path, title: entry.title, coverUrl: entry.coverUrl }))
        }),
      { silentError: true }
    )
    if (!result) return
    setImportEntries(null)
    app.toast(
      'success',
      t('importLocal.done', { n: result.imported }) +
        (result.skipped > 0 ? t('importLocal.skipped', { n: result.skipped }) : '')
    )
    app.navigate({ name: 'podcast', podcastId: LOCAL_IMPORT_PODCAST_ID })
  }

  const cleanup = async (): Promise<void> => {
    setConfirmCleanup(false)
    const ids = buckets.completed.map((episode) => episode.id)
    for (const episodeId of ids) {
      await api.download.remove({ episodeId }).catch(() => undefined)
    }
    app.toast('success', t('toast.cleared'))
  }

  const renderRow = (episode: Episode, kind: 'downloading' | 'paused' | 'completed' | 'failed'): JSX.Element => {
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
          {kind === 'downloading' || kind === 'paused' ? (
            <div className="episode-progress">
              <span className="episode-progress-fill" style={{ width: `${percent}%` }} />
            </div>
          ) : null}
        </div>
        <div className="download-row-actions">
          {kind === 'paused' ? (
            <>
              <span className="muted small">{t('downloads.paused')}</span>
              <button className="icon-button" onClick={() => void togglePauseDownloads()} title={t('downloads.resumeAll')}>
                <Icon name="play" size={15} />
              </button>
              <button className="icon-button" title={t('common.remove')} aria-label={t('common.remove')} onClick={() => void app.runTask(() => api.download.remove({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="trash" size={15} />
              </button>
            </>
          ) : kind === 'downloading' ? (
            <>
              <span className="muted small">{episode.download.state === 'queued' ? t('downloads.queued') : `${percent}%`}</span>
              <button className="icon-button" title={t('downloads.cancelDownload')} aria-label={t('downloads.cancelDownload')} onClick={() => void app.runTask(() => api.download.cancel({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="close" size={15} />
              </button>
            </>
          ) : kind === 'completed' ? (
            <>
              <button className="icon-button" title={t('downloads.openFolder')} aria-label={t('downloads.openFolder')} onClick={() => void app.runTask(() => api.download.openFolder({ episodeId: episode.id }), { silentError: true })}>
                <Icon name="folder" size={16} />
              </button>
              <button
                className="icon-button"
                title={t('common.remove')}
                aria-label={t('common.remove')}
                onClick={() => void app.runTask(() => api.download.remove({ episodeId: episode.id }), { silentError: true })}
              >
                <Icon name="trash" size={16} />
              </button>
            </>
          ) : (
            <>
              <button className="icon-button" title={t('downloads.retry')} aria-label={t('downloads.retry')} onClick={() => void app.runTask(() => api.download.start({ episodeIds: [episode.id] }), { silentError: true })}>
                <Icon name="refresh" size={16} />
              </button>
              <button
                className="icon-button"
                title={t('common.remove')}
                aria-label={t('common.remove')}
                onClick={() => void app.runTask(() => api.download.remove({ episodeId: episode.id }), { silentError: true })}
              >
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
          <button className="ghost-button" onClick={() => void pickLocalAudio()}>
            <Icon name="plus" size={16} />
            {t('importLocal.button')}
          </button>
          <button className="ghost-button" onClick={() => void togglePauseDownloads()}>
            <Icon name={downloadsPaused ? 'play' : 'pause'} size={16} />
            {downloadsPaused ? t('downloads.resumeAll') : t('downloads.pauseAll')}
          </button>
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

      {scheduleBlock.enabled && !scheduleBlock.allowed ? (
        <div className="schedule-banner">
          <Icon name="clock" size={16} />
          <span>{t(`downloads.schedule.${scheduleBlock.reason}`)}</span>
        </div>
      ) : null}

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
          <span className="stat-value">{buckets.paused.length}</span>
          <span className="stat-label">{t('downloads.paused')}</span>
        </div>
      </div>

      {buckets.downloading.length === 0 && buckets.paused.length === 0 && buckets.completed.length === 0 && buckets.failed.length === 0 ? (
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

      <section>
        <div className="section-head">
          <h2 className="section-title">{t('downloads.storageDetail')}</h2>
          <div className="button-row">
            {storageReport && storageReport.orphans.length > 0 ? (
              <button className="ghost-button small" onClick={() => setConfirmOrphans(true)}>
                {t('downloads.cleanOrphans', { n: storageReport.orphans.length })}
              </button>
            ) : null}
            <button className="ghost-button small" onClick={() => void loadStorage()}>
              {t('common.refresh')}
            </button>
          </div>
        </div>
        {storageReport ? (
          <>
            <div className="chip-row">
              <span className="chip chip-static">{t('downloads.detailFiles', { n: storageReport.totals.files })}</span>
              <span className="chip chip-static">{formatBytes(storageReport.totals.bytes)}</span>
              {storageReport.totals.missing > 0 ? (
                <span className="chip chip-static chip-warn">
                  {t('downloads.detailMissing', { n: storageReport.totals.missing })}
                </span>
              ) : null}
              {storageReport.totals.orphanFiles > 0 ? (
                <span className="chip chip-static">
                  {t('downloads.detailOrphans', { n: storageReport.totals.orphanFiles, size: formatBytes(storageReport.totals.orphanBytes) })}
                </span>
              ) : null}
            </div>
            {!storageReport.dirAccessible ? (
              <p className="muted small">{t('downloads.dirUnavailable')}</p>
            ) : null}
            {storageReport.groups.map((group) => (
              <div key={group.podcastId} className="storage-group">
                <div className="storage-group-head">
                  <span className="download-row-title">{group.title}</span>
                  <span className="muted small">
                    {t('downloads.groupSummary', { n: group.count, size: formatBytes(group.bytes) })}
                    {group.missing > 0 ? ` · ${t('downloads.detailMissing', { n: group.missing })}` : ''}
                  </span>
                </div>
                {group.entries.map((entry) => (
                  <div key={entry.episodeId} className="storage-entry">
                    <span className="storage-entry-title">{entry.episodeTitle}</span>
                    <span className="muted small">
                      {entry.exists ? formatBytes(entry.bytes) : t('downloads.fileMissing')}
                      {' · '}
                      {formatRelativeDate(entry.lastUsedAt)}
                    </span>
                    <button
                      className="icon-button"
                      onClick={() => void deleteStorageEntry(entry.episodeId, entry.episodeTitle)}
                      title={t('downloads.deleteFile')}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
            {storageReport.orphans.length > 0 ? (
              <div className="storage-group">
                <div className="storage-group-head">
                  <span className="download-row-title">{t('downloads.orphanTitle')}</span>
                </div>
                {storageReport.orphans.map((orphan) => (
                  <div key={orphan.fileName} className="storage-entry">
                    <span className="storage-entry-title">{orphan.fileName}</span>
                    <span className="muted small">{formatBytes(orphan.bytes)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <p className="muted small">{t('downloads.storageLoading')}</p>
        )}
      </section>

      {confirmOrphans ? (
        <ConfirmDialog
          open={confirmOrphans}
          title={t('downloads.cleanOrphansTitle')}
          message={t('downloads.cleanOrphansConfirm', { n: storageReport?.orphans.length ?? 0 })}
          confirmLabel={t('downloads.cleanOrphansTitle')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void deleteOrphanFiles()}
          onCancel={() => setConfirmOrphans(false)}
        />
      ) : null}

      {buckets.paused.length > 0 ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('downloads.paused')}</h2>
            <button className="ghost-button small" onClick={() => void togglePauseDownloads()}>
              {t('downloads.resumeAll')}
            </button>
          </div>
          {buckets.paused.map((episode) => renderRow(episode, 'paused'))}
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

      {importEntries ? (
        <div className="modal-backdrop" onMouseDown={() => setImportEntries(null)} role="presentation">
          <div className="modal import-modal" role="dialog" aria-modal="true" aria-label={t('importLocal.title')} onMouseDown={(event) => event.stopPropagation()}>
            <h3 className="modal-title">{t('importLocal.title')}</h3>
            <p className="muted small">{t('importLocal.hint')}</p>
            <div className="import-list">
              {importEntries.map((entry, index) => (
                <div key={`${entry.pick.path}-${index}`} className="import-row">
                  <div className="import-file">
                    <span className="import-file-name">{entry.pick.name}</span>
                    <span className="muted small">{formatBytes(entry.pick.size)}</span>
                  </div>
                  <label className="rule-name">
                    <span>{t('importLocal.titleLabel')}</span>
                    <input
                      type="text"
                      value={entry.title}
                      onChange={(event) =>
                        setImportEntries((current) =>
                          current
                            ? current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, title: event.target.value } : item
                              )
                            : current
                        )
                      }
                    />
                  </label>
                  <label className="rule-name">
                    <span>{t('importLocal.coverLabel')}</span>
                    <input
                      type="text"
                      value={entry.coverUrl}
                      placeholder="https://…"
                      onChange={(event) =>
                        setImportEntries((current) =>
                          current
                            ? current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, coverUrl: event.target.value } : item
                              )
                            : current
                        )
                      }
                    />
                  </label>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="ghost-button" onClick={() => setImportEntries(null)}>
                {t('common.cancel')}
              </button>
              <button className="primary-button" onClick={() => void commitLocalImport()}>
                <Icon name="check" size={15} />
                {t('importLocal.confirm', { n: importEntries.length })}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
