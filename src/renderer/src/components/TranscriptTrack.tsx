import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptResult } from '@shared/contracts'
import { findActiveCueIndex } from '@shared/transcript'
import { formatDuration } from '@shared/media'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'

/**
 * 播放器页面内嵌逐字稿：加载字幕、跟随播放高亮当前句并自动滚动，点击句子跳转。
 * 完整功能（导入/导出/片段/ASR）仍可通过“完整逐字稿”打开 TranscriptPanel。
 */
export function TranscriptTrack({
  episodeId,
  onOpenFull
}: {
  episodeId: string
  onOpenFull: () => void
}): JSX.Element {
  const player = usePlayer()
  const { t, locale } = useI18n()
  const [result, setResult] = useState<TranscriptResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [autoFollow, setAutoFollow] = useState(true)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let canceled = false
    setLoading(true)
    setError(null)
    void api.transcripts
      .load({ episodeId })
      .then((data) => {
        if (!canceled) setResult(data)
      })
      .catch((loadError) => {
        if (!canceled) {
          setResult(null)
          setError(errorText(loadError))
        }
      })
      .finally(() => {
        if (!canceled) setLoading(false)
      })
    return () => {
      canceled = true
    }
  }, [episodeId])

  const isCurrent = player.status.episodeId === episodeId
  const position = isCurrent ? player.status.position : null
  const activeIndex = useMemo(() => {
    if (!result || position === null) return -1
    return findActiveCueIndex(result.cues, position)
  }, [result, position])

  useEffect(() => {
    if (!autoFollow || activeIndex < 0) return
    const container = listRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-track-cue="${activeIndex}"]`)
    if (!target) return
    const top = target.offsetTop - container.clientHeight / 2 + target.clientHeight / 2
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }, [activeIndex, autoFollow])

  const jump = (start: number): void => {
    if (!isCurrent) {
      player.playEpisode(episodeId)
      window.setTimeout(() => player.seekTo(start), 700)
    } else {
      player.seekTo(start)
    }
  }

  return (
    <section className="now-playing-transcript" aria-label={t('transcript.title')}>
      <header className="now-playing-section-head">
        <h2>{t('transcript.title')}</h2>
        <div className="now-playing-transcript-actions">
          {result && result.cues.length > 0 ? (
            <button
              className={`ghost-button small ${autoFollow ? 'is-active' : ''}`}
              onClick={() => setAutoFollow(true)}
              title={t('transcript.follow')}
            >
              {autoFollow ? t('transcript.following') : t('transcript.follow')}
            </button>
          ) : null}
          <button className="ghost-button small" onClick={onOpenFull}>
            {t('transcript.openFull')}
          </button>
        </div>
      </header>

      {loading ? <div className="state-panel">{t('common.loading')}</div> : null}
      {!loading && error ? (
        <div className="state-panel">
          <span>{error}</span>
          <button className="ghost-button small" onClick={onOpenFull}>
            {t('transcript.openFull')}
          </button>
        </div>
      ) : null}
      {!loading && !error && (!result || result.cues.length === 0) ? (
        <div className="state-panel">
          <span>{t('transcript.empty')}</span>
          <button className="ghost-button small" onClick={onOpenFull}>
            {t('transcript.openFull')}
          </button>
        </div>
      ) : null}
      {!loading && result && result.cues.length > 0 ? (
        <div
          className="transcript-list now-playing-cues"
          ref={listRef}
          onWheel={() => setAutoFollow(false)}
          onTouchMove={() => setAutoFollow(false)}
        >
          {result.cues.map((cue, index) => (
            <button
              key={`${cue.start}-${index}`}
              data-track-cue={index}
              className={`cue-row ${index === activeIndex ? 'is-active' : ''}`}
              onClick={() => jump(cue.start)}
            >
              <span className="cue-time">{formatDuration(cue.start > 0 ? cue.start : 0.001, locale)}</span>
              <span className="cue-text">{cue.text}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  )
}
