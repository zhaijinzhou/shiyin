import { useEffect, useMemo, useRef, useState } from 'react'
import { findActiveCueIndex } from '@shared/transcript'
import type { GeneratedChapter, TranscriptResult } from '@shared/contracts'
import { audioSrcFor, formatDuration } from '@shared/media'
import type { AsrStatus } from '@shared/contracts'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'
import { transcribeEpisode } from '../lib/transcribe-audio'
import { exportAudioClip } from '../lib/export-clip'
import { Icon } from './Icons'

/** 打开逐字稿面板的全局事件（单集行 / 测试钩子 / 深链均可触发）。 */
export const OPEN_TRANSCRIPT_EVENT = 'shiyin:open-transcript'

export function openTranscript(episodeId: string, startSec?: number): void {
  window.dispatchEvent(new CustomEvent(OPEN_TRANSCRIPT_EVENT, { detail: { episodeId, startSec } }))
}

/**
 * 逐字稿面板（REQ-06-004 点文字跳转 / REQ-06-006 字幕导入导出）。
 * 字幕来源：主进程缓存 > 发布者 transcriptUrl；支持导入本地 VTT/SRT/JSON 与导出三种格式。
 */
export function TranscriptPanel({
  episodeId,
  startSec,
  onClose
}: {
  episodeId: string
  startSec?: number
  onClose: () => void
}): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t, locale } = useI18n()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<TranscriptResult | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [autoFollow, setAutoFollow] = useState(true)
  const [asrStatus, setAsrStatus] = useState<AsrStatus | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  const [asrPercent, setAsrPercent] = useState(0)
  const [asrError, setAsrError] = useState<string | null>(null)
  const [exportingClip, setExportingClip] = useState(false)
  const [chapters, setChapters] = useState<GeneratedChapter[]>([])
  const [chapterBusy, setChapterBusy] = useState(false)
  /** 截图/调试：?cue=<秒> 指定高亮位置（无播放时也显示跟随效果）。 */
  const forcedCue = (() => {
    const raw = new URLSearchParams(window.location.search).get('cue')
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value >= 0 ? value : null
  })()
  const listRef = useRef<HTMLDivElement | null>(null)
  const jumpedRef = useRef(false)

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.transcripts.load({ episodeId })
      setResult(data)
    } catch (loadError) {
      setError(errorText(loadError))
      setResult(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void api.asr
      .status()
      .then(setAsrStatus)
      .catch(() => setAsrStatus(null))
  }, [])

  useEffect(() => {
    setChapters([])
    void api.chapters
      .get({ episodeId })
      .then((response) => setChapters(response.chapters))
      .catch(() => setChapters([]))
  }, [episodeId])

  const generateChapters = async (): Promise<void> => {
    setChapterBusy(true)
    try {
      const response = await api.chapters.generate({ episodeId })
      setChapters(response.chapters)
      app.toast('success', t('transcript.chaptersGenerated', { n: response.chapters.length }))
    } catch (chapterError) {
      app.toast('error', errorText(chapterError))
    } finally {
      setChapterBusy(false)
    }
  }

  useEffect(() => {
    jumpedRef.current = false
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId])

  // 搜索/外部跳转：加载完成后跳到命中时间点（只跳一次）
  useEffect(() => {
    if (startSec === undefined || !result || jumpedRef.current) return
    jumpedRef.current = true
    jump(startSec)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, startSec])

  // 截图/调试：?picks=0,1 预选字幕句子（配合 ?quote=1 展示片段导出）
  useEffect(() => {
    if (!result || !selectMode) return
    const picks = new URLSearchParams(window.location.search).get('picks')
    if (!picks) return
    const indexes = picks
      .split(',')
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 0 && value < result.cues.length)
    if (indexes.length > 0) setSelected(new Set(indexes))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, selectMode])

  // 深链：?quote=1 进入摘录选择模式（截图/调试用）
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('quote') === '1') setSelectMode(true)
  }, [])

  const episode = app.snapshot?.episodes.find((item) => item.id === episodeId) ?? null
  const localReady = Boolean(episode && episode.download.state === 'done' && episode.download.filePath)

  const startLocalTranscribe = async (): Promise<void> => {
    if (!episode) return
    setTranscribing(true)
    setAsrError(null)
    setAsrPercent(0)
    try {
      const result = await transcribeEpisode({
        episodeId,
        url: audioSrcFor(episode),
        onProgress: (progress) => setAsrPercent(Math.round(progress.value * 100))
      })
      if (result.saved) await load()
      else setAsrError(t('transcript.localTranscribeEmpty'))
    } catch (transcribeError) {
      setAsrError(errorText(transcribeError))
    } finally {
      setTranscribing(false)
    }
  }

  const renderLocalTranscribe = (): JSX.Element | null => {
    if (!localReady) {
      return <span className="muted small">{t('transcript.localTranscribeDownloadHint')}</span>
    }
    if (!asrStatus || !asrStatus.available) {
      return <span className="muted small">{t('transcript.localTranscribeUnavailable')}</span>
    }
    if (transcribing) return <span className="muted small">{t('transcript.localTranscribeRunning', { percent: asrPercent })}</span>
    return (
      <button className="ghost-button small" onClick={() => void startLocalTranscribe()}>
        {t('transcript.localTranscribe')}
      </button>
    )
  }

  const jump = (start: number): void => {
    if (player.status.episodeId !== episodeId) {
      player.playEpisode(episodeId)
      window.setTimeout(() => player.seekTo(start), 700)
    } else {
      player.seekTo(start)
    }
  }

  const importFile = async (): Promise<void> => {
    const response = await app.runTask(() => api.transcripts.import({ episodeId }), { silentError: true })
    if (!response || response.canceled) return
    app.toast('success', t('transcript.imported', { n: response.count }))
    void load()
  }

  const playingThisEpisode = player.status.episodeId === episodeId && player.status.playing
  const followPosition =
    forcedCue !== null ? forcedCue : playingThisEpisode ? player.status.position : player.status.episodeId === episodeId ? player.status.position : null

  const activeCueIndex = useMemo(() => {
    if (!result || selectMode || followPosition === null) return -1
    return findActiveCueIndex(result.cues, followPosition)
  }, [result, selectMode, followPosition])

  /** 自动滚动到当前句；用户手动滚动后暂停跟随，直到点击「回到当前」。 */
  useEffect(() => {
    if (!autoFollow || activeCueIndex < 0) return
    const container = listRef.current
    if (!container) return
    const target = container.querySelector<HTMLElement>(`[data-cue-index="${activeCueIndex}"]`)
    if (!target) return
    const top = target.offsetTop - container.clientHeight / 2 + target.clientHeight / 2
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }, [activeCueIndex, autoFollow])

  const backToCurrent = (): void => {
    setAutoFollow(true)
  }

  const toggleCue = (index: number): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  /** 导出选中句对应的音频片段（REQ-07-003，仅本地/已下载音频）。 */
  const exportClip = async (): Promise<void> => {
    if (!result || selected.size === 0 || !episode) return
    if (!localReady) {
      app.toast('error', t('transcript.clipLocalOnly'))
      return
    }
    const indexes = [...selected].sort((a, b) => a - b)
    const cues = indexes.map((index) => result.cues[index]).filter(Boolean)
    if (cues.length === 0) return
    const startSec = Math.max(0, Math.floor(cues[0].start))
    const endSec = Math.ceil(cues[cues.length - 1].end)
    setExportingClip(true)
    try {
      const response = await app.runTask(
        () =>
          exportAudioClip({
            url: audioSrcFor(episode),
            startSec,
            endSec,
            suggestedName: `${result.podcastTitle}-${result.episodeTitle}-${startSec}s.wav`
          }),
        { silentError: true }
      )
      if (response && !response.canceled && response.path) {
        app.toast('success', t('transcript.clipExported', { path: response.path }))
      }
    } catch (clipError) {
      app.toast('error', errorText(clipError))
    } finally {
      setExportingClip(false)
    }
  }

  /** 把选中句保存为引用笔记（REQ-07-002）。 */
  const saveQuote = async (): Promise<void> => {
    if (!result || selected.size === 0) return
    const indexes = [...selected].sort((a, b) => a - b)
    const cues = indexes.map((index) => result.cues[index]).filter(Boolean)
    if (cues.length === 0) return
    const quoteText = cues.map((cue) => cue.text).join(' ').slice(0, 2000)
    const startSec = Math.floor(cues[0].start)
    const endSec = Math.ceil(cues[cues.length - 1].end)
    const created = await app.runTask(
      () =>
        api.notes.create({
          episodeId,
          positionSec: startSec,
          text: quoteText,
          tags: ['摘录'],
          quoteText,
          quoteStartSec: startSec,
          quoteEndSec: endSec
        }),
      { successToast: t('transcript.quoteSaved') }
    )
    if (created) {
      setSelectMode(false)
      setSelected(new Set())
    }
  }

  const exportAs = async (format: 'srt' | 'vtt' | 'json'): Promise<void> => {
    const response = await app.runTask(() => api.transcripts.export({ episodeId, format }), { silentError: true })
    if (!response || response.canceled || !response.path) return
    app.toast('success', t('transcript.exported', { n: response.count, path: response.path }))
  }

  const sourceLabel =
    result?.source === 'cache'
      ? t('transcript.source.cache')
      : result?.source === 'import'
        ? t('transcript.source.import')
        : t('transcript.source.network')

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <div className="modal transcript-modal" role="dialog" aria-modal="true" aria-label={t('transcript.title')} onMouseDown={(event) => event.stopPropagation()}>
        <header className="transcript-head">
          <div className="transcript-head-main">
            <h3 className="modal-title">{t('transcript.title')}</h3>
            <div className="transcript-meta">
              {result ? (
                <>
                  <span className="badge badge-accent">{sourceLabel}</span>
                  <span className="muted small">{t('transcript.cuesCount', { n: result.cues.length })}</span>
                  <span className="muted small">{t('transcript.seekHint')}</span>
                </>
              ) : null}
            </div>
            {result ? <div className="transcript-episode">{result.podcastTitle} · {result.episodeTitle}</div> : null}
          </div>
          <div className="transcript-actions">
            {result && result.cues.length > 0 ? (
              <button
                className={`ghost-button small ${selectMode ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectMode((value) => !value)
                  setSelected(new Set())
                }}
              >
                <Icon name="note" size={14} />
                {selectMode ? t('transcript.exitSelect') : t('transcript.selectMode')}
              </button>
            ) : null}
            {!selectMode && !autoFollow ? (
              <button className="ghost-button small is-active" onClick={backToCurrent}>
                {t('transcript.backToCurrent')}
              </button>
            ) : null}
            {selectMode ? (
              <>
                <button
                  className="ghost-button small"
                  disabled={selected.size === 0 || exportingClip || !localReady}
                  onClick={() => void exportClip()}
                >
                  {exportingClip ? t('transcript.exportingClip') : t('transcript.exportClip')}
                </button>
                <button className="primary-button small" disabled={selected.size === 0} onClick={() => void saveQuote()}>
                  {t('transcript.saveQuote', { n: selected.size })}
                </button>
              </>
            ) : null}
            <button className="ghost-button small" onClick={() => void importFile()}>
              <Icon name="downloads" size={14} />
              {t('transcript.import')}
            </button>
            <details className="menu">
              <summary className="ghost-button small">
                <Icon name="external" size={14} />
                {t('transcript.export')}
              </summary>
              <div className="menu-panel">
                {(['srt', 'vtt', 'json'] as const).map((format) => (
                  <button key={format} onClick={() => void exportAs(format)}>
                    {format.toUpperCase()}
                  </button>
                ))}
              </div>
            </details>
            <button className="icon-button" onClick={onClose} aria-label={t('common.close')}>
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>

        {result && result.cues.length > 0 ? (
          <div className="chapter-strip" aria-label={t('transcript.chapters')}>
            <span className="chapter-label">{t('transcript.chapters')}</span>
            {chapters.length > 0 ? (
              chapters.map((chapter) => (
                <button key={chapter.start} className="chapter-chip" onClick={() => jump(chapter.start)}>
                  <span className="chapter-time">{formatDuration(chapter.start > 0 ? chapter.start : 0.001, locale)}</span>
                  <span className="chapter-title">{chapter.title}</span>
                </button>
              ))
            ) : (
              <span className="muted small">{t('transcript.noChapters')}</span>
            )}
            <button className="ghost-button small" disabled={chapterBusy} onClick={() => void generateChapters()}>
              {chapterBusy
                ? t('transcript.generatingChapters')
                : chapters.length > 0
                  ? t('transcript.regenerateChapters')
                  : t('transcript.generateChapters')}
            </button>
          </div>
        ) : null}

        <div className="transcript-body">
          {loading ? (
            <div className="state-panel">
              <div className="spinner" />
              <span>{t('transcript.loading')}</span>
            </div>
          ) : error ? (
            <div className="state-panel">
              <Icon name="playlist" size={22} />
              <span>{t('transcript.loadFailed')}</span>
              <span className="muted small">{error}</span>
              <div className="button-row">
                <button className="ghost-button small" onClick={() => void load()}>
                  {t('common.retry')}
                </button>
                <button className="ghost-button small" onClick={() => void importFile()}>
                  {t('transcript.import')}
                </button>
                {renderLocalTranscribe()}
              </div>
              {asrError ? <span className="muted small">{asrError}</span> : null}
            </div>
          ) : result && result.cues.length > 0 ? (
            <div
              className="transcript-list"
              ref={listRef}
              onWheel={() => setAutoFollow(false)}
              onTouchMove={() => setAutoFollow(false)}
            >
              {result.cues.map((cue, index) => {
                const active = selected.has(index)
                return (
                  <button
                    key={`${cue.start}-${index}`}
                    data-cue-index={index}
                    className={`cue-row ${selectMode && active ? 'is-selected' : ''} ${
                      !selectMode && index === activeCueIndex ? 'is-active' : ''
                    }`}
                    onClick={() => (selectMode ? toggleCue(index) : jump(cue.start))}
                  >
                    {selectMode ? (
                      <span className={`cue-check ${active ? 'is-checked' : ''}`}>{active ? '✓' : ''}</span>
                    ) : null}
                    <span className="cue-time">{formatDuration(cue.start > 0 ? cue.start : 0.001, locale)}</span>
                    <span className="cue-text">{cue.text}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="state-panel">
              <span>{t('transcript.empty')}</span>
              <div className="button-row">
                <button className="ghost-button small" onClick={() => void importFile()}>
                  {t('transcript.import')}
                </button>
                {renderLocalTranscribe()}
              </div>
              {asrError ? <span className="muted small">{asrError}</span> : null}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
