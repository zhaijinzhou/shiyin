import type { ReactNode } from 'react'
import type { Episode, Podcast } from '@shared/contracts'
import { formatDuration, formatRelativeDate } from '@shared/media'
import { useI18n } from '../hooks/useI18n'
import { useEpisodeActions } from '../hooks/useEpisodeActions'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { api } from '../lib/api'
import { Icon } from './Icons'
import { openTranscript } from './TranscriptPanel'
import { openNote } from './NoteDialog'

/** 「加入播放列表」子菜单：只列出手动播放列表（REQ-02-011）。 */
function ManualPlaylistSubmenu({ episodeId }: { episodeId: string }): JSX.Element | null {
  const app = useApp()
  const { t } = useI18n()
  const manualPlaylists = (app.snapshot?.playlists ?? []).filter((playlist) => playlist.kind === 'manual')
  if (manualPlaylists.length === 0) return null
  return (
    <details className="submenu">
      <summary role="menuitem">{t('playlists.addTo')}</summary>
      <div className="submenu-panel">
        {manualPlaylists.map((playlist) => (
          <button
            key={playlist.id}
            onClick={async () => {
              const added = await api.playlists.addEpisodes({ playlistId: playlist.id, episodeIds: [episodeId] })
              if (added > 0) app.toast('success', t('playlists.addedTo', { name: playlist.name }))
            }}
          >
            {playlist.name}
          </button>
        ))}
      </div>
    </details>
  )
}

function clipText(text: string, max: number): string {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export interface EpisodeRowProps {
  episode: Episode
  podcast?: Podcast
  /** 在跨节目列表（队列/历史/下载）中显示节目名。 */
  showPodcast?: boolean
  /** 无法显示节目名时的来源标记（例如已取消订阅的孤儿单集）。 */
  sourceLabel?: string
  /** 额外菜单项（如「移出播放列表」），由使用方注入。 */
  extraMenuItems?: ReactNode
  onOpenPodcast?: () => void
}

/** 单集列表行：播放、进度、收藏、下载、归档、队列（REQ-03 / 05）。 */
export function EpisodeRow({
  episode,
  podcast,
  showPodcast = false,
  sourceLabel,
  extraMenuItems,
  onOpenPodcast
}: EpisodeRowProps): JSX.Element {
  const { t, locale } = useI18n()
  const player = usePlayer()
  const app = useApp()
  const actions = useEpisodeActions(episode)

  const isCurrent = player.status.episodeId === episode.id
  const playing = isCurrent && player.status.playing
  const progress = isCurrent
    ? { position: player.status.position, duration: player.status.duration || episode.durationSec }
    : { position: episode.progress?.positionSec ?? 0, duration: episode.progress?.durationSec || episode.durationSec }
  const progressPercent = progress.duration > 0 ? Math.min(100, (progress.position / progress.duration) * 100) : 0
  const showProgress = !episode.progress?.completed && progressPercent > 1 && Math.floor(progress.position) > 0
  const unplayed = !episode.progress?.completed && !episode.archived
  const download = episode.download
  const downloadPercent = download.totalBytes > 0 ? Math.min(100, Math.round((download.bytes / download.totalBytes) * 100)) : 0

  return (
    <article
      className={`episode-row ${playing ? 'playing' : ''} ${episode.archived ? 'archived' : ''} ${episode.progress?.completed ? 'completed' : ''}`}
    >
      <button
        className={`episode-play-button ${playing ? 'is-playing' : ''}`}
        onClick={() => (isCurrent ? player.toggle() : actions.play())}
        aria-label={playing ? t('common.pause') : t('common.play')}
      >
        <Icon name={playing ? 'pause' : 'play'} size={17} />
      </button>

      <div className="episode-main">
        <div className="episode-title-line">
          <button className="episode-title" onClick={() => (isCurrent ? player.toggle() : actions.play())} title={episode.title}>
            {episode.title}
          </button>
          {episode.starred ? (
            <span className="episode-star" title={t('podcast.star')}>
              <Icon name="star-filled" size={14} />
            </span>
          ) : null}
          {unplayed ? <span className="dot-unplayed" title={t('podcast.filterUnplayed')} /> : null}
        </div>

        <div className="episode-meta-line">
          {showPodcast && podcast ? (
            <button className="link-button meta-link" onClick={onOpenPodcast}>
              {podcast.title}
            </button>
          ) : null}
          {!podcast && sourceLabel ? <span className="chip chip-static chip-warn">{sourceLabel}</span> : null}
          <span>{formatRelativeDate(episode.pubDate, Date.now(), locale)}</span>
          <span className="meta-sep">·</span>
          <span>{formatDuration(episode.durationSec)}</span>
          {episode.transcriptUrl ? <span className="chip chip-static">{t('common.transcripts')}</span> : null}
          {episode.chaptersUrl ? <span className="chip chip-static">{t('common.chapters')}</span> : null}
          {download.state === 'done' ? (
            <span className="chip chip-static chip-ok">
              <Icon name="check" size={11} /> {t('common.downloaded')}
            </span>
          ) : null}
          {download.state === 'error' ? <span className="chip chip-static chip-warn">{t('common.downloadFailed')}</span> : null}
        </div>

        {episode.description ? <p className="episode-desc">{clipText(episode.description, 180)}</p> : null}

        {showProgress ? (
          <div
            className="episode-progress"
            role="progressbar"
            aria-label={t('episode.progressLabel')}
            aria-valuenow={Math.round(progressPercent)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <span className="episode-progress-fill" style={{ width: `${progressPercent}%` }} />
          </div>
        ) : null}
      </div>

      <div className="episode-actions">
        <button
          className="ghost-button small episode-transcript-button"
          onClick={() => openTranscript(episode.id)}
          title={t('transcript.open')}
          aria-label={t('transcript.open')}
        >
          {t('transcript.open')}
        </button>
        <button
          className={`icon-button ${episode.starred ? 'is-active' : ''}`}
          onClick={() => void actions.toggleStar()}
          title={episode.starred ? t('podcast.unstar') : t('podcast.star')}
          aria-label={episode.starred ? t('podcast.unstar') : t('podcast.star')}
        >
          <Icon name={episode.starred ? 'star-filled' : 'star'} size={16} />
        </button>

        {download.state === 'downloading' || download.state === 'queued' || download.state === 'paused' ? (
          <button
            className="icon-button download-progress-button"
            onClick={() => {
              if (download.state === 'paused') void api.download.resume()
              else void actions.cancelDownload()
            }}
            title={download.state === 'paused' ? t('downloads.resumeAll') : t('downloads.cancel')}
            aria-label={download.state === 'paused' ? t('downloads.resumeAll') : t('downloads.cancel')}
          >
            <span className="download-percent">
              {download.state === 'paused' ? '⏸' : download.state === 'queued' ? '…' : `${downloadPercent}%`}
            </span>
            {download.state === 'paused' ? null : <Icon name="close" size={12} className="download-cancel-icon" />}
          </button>
        ) : download.state === 'done' ? (
          <button className="icon-button is-active" onClick={() => void actions.openFolder()} title={t('downloads.openFolder')} aria-label={t('downloads.openFolder')}>
            <Icon name="check" size={17} />
          </button>
        ) : (
          <button className="icon-button" onClick={() => void actions.download()} title={t('podcast.download')} aria-label={t('podcast.download')}>
            <Icon name="downloads" size={17} />
          </button>
        )}

        <button
          className="icon-button"
          onClick={() => void actions.addToQueue('end')}
          title={t('podcast.addToQueue')}
          aria-label={t('podcast.addToQueue')}
        >
          <Icon name="plus" size={17} />
        </button>

        <details className="menu">
          <summary className="icon-button menu-trigger" aria-label={t('common.more')} title={t('common.more')}>
            <Icon name="more" size={17} />
          </summary>
          <div className="menu-panel" role="menu">
            <button role="menuitem" onClick={() => void actions.addToQueue('next')}>
              {t('podcast.playNext')}
            </button>
            <button role="menuitem" onClick={() => void actions.markPlayed(!episode.progress?.completed)}>
              {episode.progress?.completed ? t('podcast.markUnplayed') : t('podcast.markPlayed')}
            </button>
            <button role="menuitem" onClick={() => void actions.toggleArchive()}>
              {episode.archived ? t('podcast.unarchive') : t('podcast.archive')}
            </button>
            {episode.progress ? (
              <button role="menuitem" onClick={() => void actions.clearProgress()}>
                {t('podcast.clearProgress')}
              </button>
            ) : null}
            {download.state === 'done' ? (
              <button role="menuitem" onClick={() => void actions.removeDownload()}>
                {t('downloads.delete')}
              </button>
            ) : null}
            {episode.link ? (
              <button role="menuitem" onClick={() => void actions.openLink()}>
                {t('podcast.website')}
              </button>
            ) : null}
            <ManualPlaylistSubmenu episodeId={episode.id} />
            <button role="menuitem" onClick={() => openNote(episode.id)}>
              {t('notes.add')}
            </button>
            <button role="menuitem" onClick={() => openTranscript(episode.id)}>
              {t('transcript.open')}
            </button>
            {episode.audioUrl ? (
              <>
                <button
                  role="menuitem"
                  onClick={() => {
                    void navigator.clipboard.writeText(episode.audioUrl).then(
                      () => app.toast('success', t('player.audioUrlCopied')),
                      () => app.toast('error', t('player.audioUrlCopyFailed'))
                    )
                  }}
                >
                  {t('player.copyAudioUrl')}
                </button>
                <button role="menuitem" onClick={() => void api.app.openExternal(episode.audioUrl)}>
                  {t('player.openAudioInBrowser')}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    void api.media.probe(episode.audioUrl).then(async (result) => {
                      const text = JSON.stringify(result, null, 2)
                      try {
                        await navigator.clipboard.writeText(text)
                        app.toast('info', t('player.probeCopied'))
                      } catch {
                        app.toast('info', text.slice(0, 180))
                      }
                    })
                  }}
                >
                  {t('player.probeAudioUrl')}
                </button>
              </>
            ) : null}
            {extraMenuItems ?? null}
          </div>
        </details>
      </div>
    </article>
  )
}
