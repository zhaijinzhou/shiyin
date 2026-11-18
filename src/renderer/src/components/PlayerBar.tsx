import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDuration } from '@shared/media'
import { SLEEP_PRESETS } from '@shared/sleep'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { openNote } from './NoteDialog'
import { openTranscript } from './TranscriptPanel'
import { api } from '../lib/api'
import { CoverImage } from './CoverImage'
import { EpisodeDetailDialog } from './EpisodeDetailDialog'
import { Icon } from './Icons'

const RATES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.8, 2, 2.5, 3]

/** 底部播放条（REQ-03-001 / 03-002 / 03-003 / 03-008 / 03-009）。 */
export function PlayerBar(): JSX.Element {
  const { snapshot, navigate, settings } = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const { status, currentEpisode } = player
  const podcast = useMemo(
    () => snapshot?.podcasts.find((item) => item.id === currentEpisode?.podcastId),
    [snapshot, currentEpisode]
  )

  const [dragValue, setDragValue] = useState<number | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const sliderRef = useRef<HTMLInputElement | null>(null)
  const sleepMenuRef = useRef<HTMLDetailsElement | null>(null)

  const chooseSleep = useCallback(
    (preset: number | 'end' | 'off') => {
      player.setSleepTimer(preset)
      if (sleepMenuRef.current) sleepMenuRef.current.open = false
    },
    [player]
  )

  const duration = status.duration || currentEpisode?.durationSec || 0
  const displayPosition = dragValue ?? status.position
  const progressPercent = duration > 0 ? Math.min(100, (displayPosition / duration) * 100) : 0

  const commitSeek = useCallback(() => {
    if (dragValue === null) return
    player.seekTo(dragValue)
    setDragValue(null)
  }, [dragValue, player])

  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') commitSeek()
    }
    window.addEventListener('keyup', onKeyUp)
    return () => window.removeEventListener('keyup', onKeyUp)
  }, [commitSeek])

  if (!currentEpisode) {
    return (
      <footer className="player-bar player-idle">
        <div className="player-idle-inner">
          <Icon name="wave" size={18} />
          <span>{t('player.noTrack')}</span>
          <span className="player-idle-hint">{t('settings.keys.playPause')} · Space</span>
        </div>
        <button className="ghost-button small" onClick={() => navigate({ name: 'queue' })}>
          <Icon name="queue" size={16} />
          {t('player.queue')}
          {snapshot && snapshot.queue.length > 0 ? <span className="pill">{snapshot.queue.length}</span> : null}
        </button>
      </footer>
    )
  }

  return (
    <footer className="player-bar">
      <div className="player-track">
        <CoverImage src={currentEpisode.imageUrl || podcast?.imageUrl || ''} alt={currentEpisode.title} size={54} radius={10} />
        <div className="player-track-meta">
          <button className="player-track-title" title={currentEpisode.title} onClick={() => setDetailOpen(true)}>
            {currentEpisode.title}
          </button>
          <div className="player-track-sub">
            <button className="link-button" onClick={() => navigate({ name: 'podcast', podcastId: currentEpisode.podcastId })}>
              {podcast?.title ?? ''}
            </button>
            {status.buffering ? <span className="player-status">{t('player.buffering')}</span> : null}
          </div>
        </div>
      </div>

      <div className="player-center">
        <div className="player-controls">
          <button className="icon-button" onClick={() => player.previous()} title={t('player.previous')} aria-label={t('player.previous')}>
            <Icon name="skip-back" size={18} />
          </button>
          <button
            className="icon-button"
            onClick={() => player.skip(-settings.skipBackSec)}
            title={t('player.skipBack', { n: settings.skipBackSec })}
            aria-label={t('player.skipBack', { n: settings.skipBackSec })}
          >
            <Icon name="back-10" size={20} />
          </button>
          <button
            className="play-button"
            onClick={() => player.toggle()}
            aria-label={status.playing ? t('common.pause') : t('common.play')}
          >
            <Icon name={status.playing ? 'pause' : 'play'} size={22} />
          </button>
          <button
            className="icon-button"
            onClick={() => player.skip(settings.skipForwardSec)}
            title={t('player.skipForward', { n: settings.skipForwardSec })}
            aria-label={t('player.skipForward', { n: settings.skipForwardSec })}
          >
            <Icon name="forward-30" size={20} />
          </button>
          <button className="icon-button" onClick={() => player.next()} title={t('player.next')} aria-label={t('player.next')}>
            <Icon name="skip-forward" size={18} />
          </button>
        </div>

        <div className="player-progress">
          <span className="time-label">{formatDuration(displayPosition)}</span>
          <div className="slider-wrap">
            <div className="slider-progress" style={{ width: `${progressPercent}%` }} />
            <input
              ref={sliderRef}
              className="range-input"
              type="range"
              min={0}
              max={Math.max(1, Math.round(duration))}
              step={1}
              value={Math.round(displayPosition)}
              onChange={(event) => setDragValue(Number(event.target.value))}
              onMouseUp={commitSeek}
              onTouchEnd={commitSeek}
              onKeyUp={commitSeek}
              aria-label={t('player.progress')}
            />
          </div>
          <span className="time-label">{formatDuration(duration)}</span>
        </div>
      </div>

      <div className="player-right">
        <label className="rate-select" title={t('player.rate')}>
          <span className="rate-current">{status.rate.toFixed(1)}×</span>
          <select
            value={String(status.rate)}
            onChange={(event) => player.setRate(Number(event.target.value))}
            aria-label={t('player.rate')}
          >
            {RATES.map((rate) => (
              <option key={rate} value={rate}>
                {rate.toFixed(1)}×
              </option>
            ))}
          </select>
        </label>
        <button className="icon-button" onClick={() => player.toggleMute()} aria-label={status.muted ? t('player.unmute') : t('player.mute')}>
          <Icon name={status.muted || status.volume === 0 ? 'volume-mute' : 'volume'} size={18} />
        </button>
        <input
          className="range-input volume-input"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={status.muted ? 0 : status.volume}
          onChange={(event) => player.setVolume(Number(event.target.value))}
          aria-label={t('player.volume')}
        />
        <button
          className="icon-button"
          disabled={!player.status.episodeId}
          onClick={() => player.status.episodeId && openNote(player.status.episodeId, player.status.position)}
          title={t('notes.add')}
          aria-label={t('notes.add')}
        >
          <Icon name="note" size={18} />
        </button>
        <button
          className="icon-button"
          disabled={!player.status.episodeId}
          onClick={() => player.status.episodeId && openTranscript(player.status.episodeId)}
          aria-label={t('transcript.open')}
          title={t('transcript.open')}
        >
          <Icon name="playlist" size={18} />
        </button>
        <button
          className="icon-button"
          onClick={() => void api.mini.toggle()}
          aria-label={t('player.mini')}
          title={t('player.mini')}
        >
          <Icon name="mini" size={18} />
        </button>
        <details className="menu menu-up" ref={sleepMenuRef}>
          <summary
            className={`icon-button ${player.sleep.mode !== 'off' ? 'is-active' : ''}`}
            aria-label={t('player.sleep')}
            title={t('player.sleep')}
          >
            <Icon name="moon" size={18} />
            {player.sleep.mode !== 'off' ? <span className="sleep-badge">{player.sleep.label}</span> : null}
          </summary>
          <div className="menu-panel" role="menu">
            {SLEEP_PRESETS.map((preset) => (
              <button key={String(preset.minutes)} role="menuitem" onClick={() => chooseSleep(preset.minutes)}>
                {t(preset.labelKey)}
              </button>
            ))}
            <button role="menuitem" onClick={() => chooseSleep('off')}>
              {t('sleep.off')}
            </button>
          </div>
        </details>
        <button className="icon-button" onClick={() => navigate({ name: 'queue' })} aria-label={t('player.queue')} title={t('player.queue')}>
          <Icon name="queue" size={19} />
          {snapshot && snapshot.queue.length > 0 ? <span className="icon-badge">{snapshot.queue.length}</span> : null}
        </button>
      </div>
      {detailOpen && currentEpisode ? (
        <EpisodeDetailDialog episode={currentEpisode} podcast={podcast ?? null} onClose={() => setDetailOpen(false)} />
      ) : null}
    </footer>
  )
}
