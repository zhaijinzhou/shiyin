import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { Episode, Podcast } from '@shared/contracts'
import { formatDuration, formatRelativeDate } from '@shared/media'
import { usePlayer } from '../state/PlayerProvider'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { openNote } from './NoteDialog'
import { openTranscript } from './TranscriptPanel'
import { CoverImage } from './CoverImage'
import { Icon } from './Icons'

/** 剧集详情对话框：完整简介 + 播放/逐字稿/笔记/节目页入口（点击播放条标题打开）。 */
export function EpisodeDetailDialog({
  episode,
  podcast,
  onClose
}: {
  episode: Episode
  podcast: Podcast | null
  onClose: () => void
}): JSX.Element {
  const player = usePlayer()
  const app = useApp()
  const { t, locale } = useI18n()
  const isCurrent = player.status.episodeId === episode.id
  const playing = isCurrent && player.status.playing

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div
        className="modal episode-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('episode.detail.title')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="episode-detail-head">
          <CoverImage src={episode.imageUrl || podcast?.imageUrl || ''} alt={episode.title} size={96} radius={14} />
          <div className="episode-detail-meta">
            <h2 className="episode-detail-title">{episode.title}</h2>
            <div className="muted small">
              {podcast ? podcast.title : ''} · {formatRelativeDate(episode.pubDate, Date.now(), locale)} ·{' '}
              {formatDuration(episode.durationSec, locale)}
            </div>
          </div>
        </div>

        <div className="episode-detail-actions">
          <button
            className="primary-button small"
            onClick={() => {
              if (isCurrent) player.toggle()
              else player.playEpisode(episode.id)
            }}
          >
            <Icon name={playing ? 'pause' : 'play'} size={15} /> {playing ? t('common.pause') : t('common.play')}
          </button>
          <button className="ghost-button small" onClick={() => openTranscript(episode.id)}>
            <Icon name="playlist" size={15} /> {t('transcript.open')}
          </button>
          <button className="ghost-button small" onClick={() => openNote(episode.id, isCurrent ? player.status.position : 0)}>
            <Icon name="note" size={15} /> {t('notes.add')}
          </button>
          {podcast ? (
            <button
              className="ghost-button small"
              onClick={() => {
                app.navigate({ name: 'podcast', podcastId: podcast.id })
                onClose()
              }}
            >
              {t('episode.detail.openPodcast')}
            </button>
          ) : null}
          <button className="ghost-button small" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>

        <h3 className="episode-detail-section">{t('episode.detail.description')}</h3>
        <div className="episode-detail-desc">
          {episode.description ? episode.description : <span className="muted">{t('episode.detail.noDescription')}</span>}
        </div>
      </div>
    </div>,
    document.body
  )
}
