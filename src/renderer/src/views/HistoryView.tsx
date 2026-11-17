import { useMemo, useState } from 'react'
import type { HistoryEntry } from '@shared/contracts'
import { formatDuration, formatListened, formatRelativeDate } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

/** 播放历史（REQ-03-011）：按时间倒序，记录收听量与进度。 */
export function HistoryView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t, locale } = useI18n()
  const [confirmClear, setConfirmClear] = useState(false)

  const groups = useMemo(() => {
    const episodes = new Map((app.snapshot?.episodes ?? []).map((episode) => [episode.id, episode]))
    const podcasts = new Map((app.snapshot?.podcasts ?? []).map((podcast) => [podcast.id, podcast]))
    const output = new Map<string, Array<{ entry: HistoryEntry; title: string; imageUrl: string; podcastTitle: string; durationSec: number; episodeId: string }>>()
    for (const entry of app.snapshot?.history ?? []) {
      const episode = episodes.get(entry.episodeId)
      if (!episode) continue
      const podcast = podcasts.get(entry.podcastId)
      const key = formatRelativeDate(entry.startedAt, Date.now(), locale)
      const list = output.get(key) ?? []
      list.push({
        entry,
        title: episode.title,
        imageUrl: episode.imageUrl,
        podcastTitle: podcast?.title ?? '',
        durationSec: episode.progress?.durationSec || episode.durationSec,
        episodeId: episode.id
      })
      output.set(key, list)
    }
    return [...output.entries()]
  }, [app.snapshot?.episodes, app.snapshot?.history, app.snapshot?.podcasts, locale])

  const clear = async (): Promise<void> => {
    setConfirmClear(false)
    await app.runTask(() => api.history.clear(), { silentError: true })
  }

  return (
    <div className="view history-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('history.title')}</h1>
          <p className="view-subtitle">
            {app.snapshot
              ? t('history.summary', {
                  time: formatListened(app.snapshot.stats.listenedSec, locale),
                  days: app.snapshot.stats.streakDays
                })
              : ''}
          </p>
        </div>
        <div className="header-actions">
          <button className="ghost-button" disabled={(app.snapshot?.history.length ?? 0) === 0} onClick={() => setConfirmClear(true)}>
            <Icon name="trash" size={16} />
            {t('history.clear')}
          </button>
        </div>
      </header>

      {(app.snapshot?.history.length ?? 0) === 0 ? (
        <div className="empty-state">
          <Icon name="history" size={40} />
          <p>{t('history.empty')}</p>
        </div>
      ) : (
        groups.map(([label, items]) => (
          <section key={label} className="history-group">
            <div className="section-head">
              <h2 className="section-title">{label}</h2>
              <span className="muted small">{t('history.count', { n: items.length })}</span>
            </div>
            <div className="history-list">
              {items.map(({ entry, title, imageUrl, podcastTitle, durationSec, episodeId }) => (
                <div key={entry.id} className="history-row">
                  <CoverImage src={imageUrl} alt={title} size={44} radius={9} />
                  <div className="history-row-body">
                    <button className="history-row-title" onClick={() => player.playEpisode(episodeId)}>
                      {title}
                    </button>
                    <div className="muted small">
                      {podcastTitle}
                      {entry.listenedSec > 0 ? ` · ${t('history.listened', { t: formatListened(entry.listenedSec, locale) })}` : ''}
                      {durationSec > 0 ? ` · ${t('history.totalDuration', { t: formatDuration(durationSec) })}` : ''}
                    </div>
                  </div>
                  <div className="history-row-time muted small">{new Date(entry.startedAt).toLocaleTimeString()}</div>
                  <button className="icon-button" onClick={() => player.playEpisode(episodeId)} title={t('common.play')}>
                    <Icon name="play" size={15} />
                  </button>
                  <button
                    className="icon-button"
                    onClick={() => void app.runTask(() => api.history.remove({ entryId: entry.id }), { silentError: true })}
                    title={t('common.delete')}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      <ConfirmDialog
        open={confirmClear}
        title={t('history.clear')}
        message={t('history.clearConfirm')}
        danger
        confirmLabel={t('history.clear')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void clear()}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
