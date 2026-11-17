import { useEffect, useMemo, useRef, useState } from 'react'
import type { Locale, PlayerBroadcast } from '@shared/contracts'
import { translate } from '@shared/i18n'
import { formatDuration } from '@shared/media'
import { api } from './lib/api'
import { Icon } from './components/Icons'
import { CoverImage } from './components/CoverImage'

/**
 * 迷你播放器窗口（REQ-03-015）。
 *
 * 该窗口不持有音频元素：只订阅主窗口广播的播放状态并发送命令，
 * 保证同一时刻只有主窗口在真正播放（ADR-010）。
 */
export function MiniPlayerApp(): JSX.Element {
  const query = useMemo(() => new URLSearchParams(window.location.search), [])
  const [state, setState] = useState<PlayerBroadcast | null>(null)
  const [locale, setLocale] = useState<Locale>(query.get('locale') === 'en-US' ? 'en-US' : 'zh-CN')
  const progressRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let disposed = false
    void api.player.getLast().then((value) => {
      if (!disposed && value) setState(value)
    })
    const off = api.player.onBroadcast((value) => setState(value))
    return () => {
      disposed = true
      off()
    }
  }, [])

  useEffect(() => {
    if (!state) return
    const root = document.documentElement
    root.dataset.theme = state.theme === 'system' ? 'dark' : state.theme
    root.style.setProperty('--accent', state.accent)
    root.lang = state.locale
    setLocale(state.locale)
  }, [state])

  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key, params)

  const position = state?.position ?? 0
  const duration = state?.duration ?? 0
  const percent = duration > 0 ? Math.min(100, (position / duration) * 100) : 0

  const seekFromPointer = (clientX: number): void => {
    const element = progressRef.current
    if (!element || duration <= 0) return
    const rect = element.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    api.player.command('seek-to', ratio * duration)
  }

  return (
    <div className="mini-shell">
      <div className="mini-drag">
        <span className="brand-mark mini-brand">
          <Icon name="wave" size={12} />
        </span>
        <span className="mini-brand-name">{t('app.name')}</span>
        <span className="mini-spacer" />
        <button className="mini-window-button" onClick={() => api.mini.showMain()} title={t('mini.openMain')} aria-label={t('mini.openMain')}>
          <Icon name="external" size={13} />
        </button>
        <button className="mini-window-button" onClick={() => api.mini.close()} title={t('common.close')} aria-label={t('common.close')}>
          <Icon name="close" size={13} />
        </button>
      </div>

      {state?.hasEpisode ? (
        <div className="mini-body">
          <CoverImage src={state.imageUrl} alt={state.title} size={72} radius={10} />
          <div className="mini-main">
            <div className="mini-title" title={state.title}>
              {state.title}
            </div>
            <div className="mini-sub" title={state.podcastTitle}>
              {state.podcastTitle}
            </div>
            <div
              className="mini-progress"
              ref={progressRef}
              onClick={(event) => seekFromPointer(event.clientX)}
              role="progressbar"
              aria-valuenow={Math.round(percent)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span className="mini-progress-fill" style={{ width: `${percent}%` }} />
            </div>
            <div className="mini-times">
              <span>{formatDuration(position)}</span>
              <span>{formatDuration(duration)}</span>
            </div>
            <div className="mini-controls">
              <button className="mini-control" onClick={() => api.player.command('prev')} aria-label={t('player.previous')}>
                <Icon name="skip-back" size={16} />
              </button>
              <button className="mini-play" onClick={() => api.player.command('play-pause')} aria-label={state.playing ? t('common.pause') : t('common.play')}>
                <Icon name={state.playing ? 'pause' : 'play'} size={18} />
              </button>
              <button className="mini-control" onClick={() => api.player.command('next')} aria-label={t('player.next')}>
                <Icon name="skip-forward" size={16} />
              </button>
              <span className="mini-rate">{state.rate.toFixed(1)}×</span>
              {state.buffering ? <span className="mini-buffering">{t('player.buffering')}</span> : null}
            </div>
          </div>
        </div>
      ) : (
        <div className="mini-empty">
          <Icon name="wave" size={18} />
          <span>{t('mini.noEpisode')}</span>
          <button className="ghost-button small" onClick={() => api.mini.showMain()}>
            {t('mini.openMain')}
          </button>
        </div>
      )}
    </div>
  )
}
