import { useEffect, useMemo, useRef, useState } from 'react'
import type { TranscriptResult } from '@shared/contracts'
import { findActiveParagraphIndex, groupTranscriptCues } from '@shared/transcript'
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
  const paragraphs = useMemo(() => (result ? groupTranscriptCues(result.cues) : []), [result])
  const activeIndex = useMemo(() => {
    if (paragraphs.length === 0 || position === null) return -1
    return findActiveParagraphIndex(paragraphs, position)
  }, [paragraphs, position])

  useEffect(() => {
    if (!autoFollow || activeIndex < 0) return
    const container = listRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-track-paragraph="${activeIndex}"]`)
    if (!target) return
    // 用 rect 计算相对容器的偏移，避免 offsetTop 相对页面导致高亮被埋在下方
    const containerRect = container.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const delta = targetRect.top - containerRect.top - container.clientHeight / 2 + targetRect.height / 2
    container.scrollTo({ top: Math.max(0, container.scrollTop + delta), behavior: 'smooth' })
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
          {paragraphs.map((paragraph, index) => (
            <button
              key={`${paragraph.start}-${index}`}
              data-track-paragraph={index}
              className={`cue-row transcript-paragraph ${index === activeIndex ? 'is-active' : ''}`}
              onClick={() => jump(paragraph.start)}
            >
              <span className="cue-time">{formatDuration(paragraph.start > 0 ? paragraph.start : 0.001, locale)}</span>
              <span className="cue-text">{paragraph.text}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  )
}
