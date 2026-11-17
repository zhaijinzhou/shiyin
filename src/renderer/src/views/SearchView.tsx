import { useEffect, useMemo, useRef, useState } from 'react'
import type { SearchHit, SearchHitKind, SearchResponse } from '@shared/contracts'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api, errorText } from '../lib/api'
import { Icon } from '../components/Icons'
import { openTranscript } from '../components/TranscriptPanel'
import { openNote } from '../components/NoteDialog'

/**
 * 全文搜索页面（REQ-06-005）。
 *
 * 检索在主进程完成（节目/单集/笔记/字幕；不联网），本页只负责输入、分组展示与跳转：
 * - 节目 → 节目详情；
 * - 单集 → 播放并打开节目详情；
 * - 字幕 → 打开逐字稿并跳到命中时间点；
 * - 笔记 → 打开该单集笔记（定位到笔记时间点）。
 */
export function SearchView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const initial = useMemo(() => new URLSearchParams(window.location.search).get('search') ?? '', [])
  const [query, setQuery] = useState(initial)
  const [result, setResult] = useState<SearchResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestSeq = useRef(0)

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResult(null)
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    const seq = requestSeq.current + 1
    requestSeq.current = seq
    const timer = window.setTimeout(() => {
      void api.search
        .query({ query: trimmed })
        .then((data) => {
          if (requestSeq.current !== seq) return
          setResult(data)
          setError(null)
        })
        .catch((searchError) => {
          if (requestSeq.current !== seq) return
          setError(errorText(searchError))
          setResult(null)
        })
        .finally(() => {
          if (requestSeq.current === seq) setLoading(false)
        })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [query])

  const openHit = (hit: SearchHit): void => {
    if (hit.kind === 'podcast' && hit.podcastId) {
      app.navigate({ name: 'podcast', podcastId: hit.podcastId })
      return
    }
    if (hit.kind === 'note' && hit.episodeId) {
      openNote(hit.episodeId, hit.positionSec)
      return
    }
    if (hit.kind === 'transcript' && hit.episodeId) {
      openTranscript(hit.episodeId, hit.cueStart)
      return
    }
    if (hit.episodeId) {
      player.playEpisode(hit.episodeId)
      if (hit.podcastId) app.navigate({ name: 'podcast', podcastId: hit.podcastId })
    }
  }

  const kinds: SearchHitKind[] = ['transcript', 'episode', 'note', 'podcast']
  const groups = kinds
    .map((kind) => ({ kind, hits: result?.hits.filter((hit) => hit.kind === kind) ?? [] }))
    .filter((group) => group.hits.length > 0)

  return (
    <div className="view search-view">
      <header className="view-header">
        <div>
          <h1>{t('nav.search')}</h1>
          <p className="view-subtitle">{t('search.subtitle')}</p>
        </div>
      </header>

      <div className="search-input-row">
        <Icon name="search" size={16} />
        <input
          type="search"
          autoFocus
          value={query}
          aria-label={t('search.placeholder')}
          placeholder={t('search.placeholder')}
          onChange={(event) => setQuery(event.target.value)}
        />
        {loading ? <div className="spinner small" aria-label={t('search.searching')} /> : null}
      </div>

      {!query.trim() ? <p className="muted small search-hint">{t('search.hint')}</p> : null}
      {error ? <p className="muted small">{error}</p> : null}
      {result && query.trim() && result.hits.length === 0 && !loading ? (
        <div className="state-panel">
          <Icon name="search" size={22} />
          <span>{t('search.noResults')}</span>
        </div>
      ) : null}
      {result && result.truncated ? <p className="muted small search-hint">{t('search.truncated')}</p> : null}

      {groups.map((group) => (
        <section key={group.kind} className="search-group" aria-label={t(`search.kind.${group.kind}`)}>
          <h2>
            {t(`search.kind.${group.kind}`)} <span className="muted small">{group.hits.length}</span>
          </h2>
          <div className="search-results">
            {group.hits.map((hit) => (
              <button key={`${hit.kind}-${hit.id}`} className="search-result" onClick={() => openHit(hit)}>
                <span className="search-result-title">
                  {hit.cueStart !== undefined ? <span className="search-cue">{formatCue(hit.cueStart)}</span> : null}
                  {hit.title}
                </span>
                <span className="search-result-subtitle">
                  {hit.subtitle}
                  {hit.kind === 'transcript' ? ` · ${t('search.jumpToCue')}` : ''}
                </span>
                <span className="search-result-snippet">{hit.snippet}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function formatCue(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const pad = (value: number): string => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}
