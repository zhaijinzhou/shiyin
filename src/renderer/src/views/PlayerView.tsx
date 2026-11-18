import { useMemo, useState } from 'react'
import { formatDuration, formatRelativeDate } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { openNote } from '../components/NoteDialog'
import { CoverImage } from '../components/CoverImage'
import { Icon } from '../components/Icons'
import { TranscriptTrack } from '../components/TranscriptTrack'
import { openTranscript } from '../components/TranscriptPanel'

/**
 * 独立播放器页面：封面/标题/简介 + 播放控制 + 内嵌逐字稿（跟随高亮）。
 * 点击底部播放条的单集标题进入本页。
 */
export function PlayerView({ episodeId }: { episodeId: string }): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t, locale } = useI18n()
  const [tab, setTab] = useState<'transcript' | 'about'>('transcript')

  const episode = useMemo(
    () => app.snapshot?.episodes.find((item) => item.id === episodeId) ?? null,
    [app.snapshot, episodeId]
  )
  const podcast = useMemo(
    () => app.snapshot?.podcasts.find((item) => item.id === episode?.podcastId) ?? null,
    [app.snapshot, episode]
  )

  if (!episode) {
    return (
      <div className="now-playing empty">
        <p className="muted">{t('player.missing')}</p>
        <button className="ghost-button" onClick={() => app.back()}>
          {t('common.back')}
        </button>
      </div>
    )
  }

  const isCurrent = player.status.episodeId === episode.id
  const playing = isCurrent && player.status.playing
  const position = isCurrent ? player.status.position : (episode.progress?.positionSec ?? 0)
  const duration = isCurrent && player.status.duration > 0 ? player.status.duration : episode.durationSec

  return (
    <div className="now-playing">
      <button className="now-playing-back" onClick={() => app.back()}>
        <Icon name="chevron-left" size={16} /> {t('common.back')}
      </button>

      <div className="now-playing-hero">
        <CoverImage src={episode.imageUrl || podcast?.imageUrl || ''} alt={episode.title} size={240} radius={20} />
        <div className="now-playing-info">
          <h1>{episode.title}</h1>
          <div className="now-playing-meta">
            {podcast ? (
              <button className="link-button" onClick={() => app.navigate({ name: 'podcast', podcastId: podcast.id })}>
                {podcast.title}
              </button>
            ) : null}
            <span>·</span>
            <span>{formatRelativeDate(episode.pubDate, Date.now(), locale)}</span>
            <span>·</span>
            <span>{formatDuration(duration, locale)}</span>
            {episode.download.state === 'done' ? <span className="pill">{t('player.downloaded')}</span> : null}
          </div>

          <div className="now-playing-progress">
            <div className="progress-track">
              <span style={{ width: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%` }} />
            </div>
            <div className="muted small">
              {formatDuration(position, locale)} / {formatDuration(duration, locale)}
            </div>
          </div>

          <div className="now-playing-controls">
            <button
              className="primary-button now-playing-play"
              onClick={() => {
                if (isCurrent) player.toggle()
                else player.playEpisode(episode.id)
              }}
            >
              <Icon name={playing ? 'pause' : 'play'} size={18} /> {playing ? t('common.pause') : t('common.play')}
            </button>
            <button
              className="ghost-button"
              onClick={() => openNote(episode.id, isCurrent ? player.status.position : 0)}
            >
              <Icon name="note" size={16} /> {t('notes.add')}
            </button>
            <button className="ghost-button" onClick={() => openTranscript(episode.id)}>
              <Icon name="playlist" size={16} /> {t('player.openTranscriptFull')}
            </button>
          </div>
        </div>
      </div>

      <div className="now-playing-tabs" role="tablist" aria-label={t('episode.detail.title')}>
        <button
          role="tab"
          aria-selected={tab === 'transcript'}
          className={`now-playing-tab ${tab === 'transcript' ? 'is-active' : ''}`}
          onClick={() => setTab('transcript')}
        >
          {t('transcript.title')}
        </button>
        <button
          role="tab"
          aria-selected={tab === 'about'}
          className={`now-playing-tab ${tab === 'about' ? 'is-active' : ''}`}
          onClick={() => setTab('about')}
        >
          {t('episode.detail.description')}
        </button>
      </div>

      {tab === 'transcript' ? (
        <TranscriptTrack episodeId={episode.id} onOpenFull={() => openTranscript(episode.id)} />
      ) : (
        <section className="now-playing-about">
          <div className="episode-detail-desc">{episode.description || <span className="muted">{t('episode.detail.noDescription')}</span>}</div>
        </section>
      )}
    </div>
  )
}
