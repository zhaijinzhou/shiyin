import { useEffect, useMemo, useState } from 'react'
import type { Note } from '@shared/contracts'
import { formatDuration, formatRelativeDate } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { NoteDialog } from '../components/NoteDialog'
import { ShareCardDialog } from '../components/ShareCardDialog'
import { Icon } from '../components/Icons'

/**
 * 全局笔记视图（REQ-07-001 / 07-006 / 07-007）。
 * - 搜索正文、按标签过滤；
 * - 「当前片段笔记」：播放位置 ±5 秒内的笔记；
 * - 点击时间戳回到对应位置；来源单集不存在时标注「来源不可用」；
 * - 导出 Markdown（全部或按单集）。
 */
export function NotesView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t, locale } = useI18n()
  const snapshot = app.snapshot
  const notes = snapshot?.notes ?? []
  const podcasts = snapshot?.podcasts ?? []
  const episodes = snapshot?.episodes ?? []
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [editing, setEditing] = useState<Note | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null)
  const [shareTarget, setShareTarget] = useState<Note | null>(null)

  // 深链：?card=1 打开第一条（优先摘录）笔记的分享卡片（截图/调试用）
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('card') !== '1') return
    const first = notes.find((note) => note.quoteText) ?? notes[0]
    if (first) setShareTarget(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.length])

  const podcastById = useMemo(() => new Map(podcasts.map((podcast) => [podcast.id, podcast])), [podcasts])
  const episodeById = useMemo(() => new Map(episodes.map((episode) => [episode.id, episode])), [episodes])
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const note of notes) for (const tag of note.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [notes])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return notes
      .filter((note) => {
        if (tagFilter && !note.tags.includes(tagFilter)) return false
        if (!keyword) return true
        return note.text.toLowerCase().includes(keyword) || note.tags.some((tag) => tag.toLowerCase().includes(keyword))
      })
      .sort((a, b) => b.createdAt - a.createdAt)
  }, [notes, query, tagFilter])

  const groups = useMemo(() => {
    const map = new Map<string, Note[]>()
    for (const note of filtered) {
      const list = map.get(note.episodeId) ?? []
      list.push(note)
      map.set(note.episodeId, list)
    }
    return [...map.entries()].map(([episodeId, list]) => ({
      episodeId,
      episode: episodeById.get(episodeId),
      podcast: podcastById.get(list[0]?.podcastId ?? ''),
      notes: list.sort((a, b) => a.positionSec - b.positionSec)
    }))
  }, [filtered, episodeById, podcastById])

  const currentNotes = useMemo(() => {
    if (!player.status.episodeId) return []
    const position = player.status.position
    return notes.filter(
      (note) => note.episodeId === player.status.episodeId && Math.abs(note.positionSec - position) <= 5
    )
  }, [notes, player.status.episodeId, player.status.position])

  /** 引用失效：单集时长明显短于引用结束时间（媒体更新导致时间轴变化）。 */
  const isQuoteStale = (note: Note): boolean => {
    if (!note.quoteText) return false
    const episode = episodeById.get(note.episodeId)
    if (!episode || episode.durationSec <= 0) return false
    return (note.quoteEndSec ?? note.positionSec) > episode.durationSec + 5
  }

  const jump = (note: Note): void => {
    const episode = episodeById.get(note.episodeId)
    if (!episode) return
    if (player.status.episodeId !== note.episodeId) {
      player.playEpisode(note.episodeId)
      window.setTimeout(() => player.seekTo(note.positionSec), 700)
    } else {
      player.seekTo(note.positionSec)
    }
  }

  const removeNote = async (): Promise<void> => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    await app.runTask(() => api.notes.remove({ noteId: target.id }), { successToast: t('notes.deleted') })
  }

  const exportObsidian = async (): Promise<void> => {
    const result = await app.runTask(() => api.notes.exportObsidian({}), { silentError: true })
    if (result && !result.canceled && result.path) {
      app.toast(
        result.failed > 0 ? 'info' : 'success',
        t('notes.exportedObsidian', { n: result.count, path: result.path, failed: result.failed })
      )
    }
  }

  const exportMarkdown = async (episodeId?: string): Promise<void> => {
    const result = await app.runTask(() => api.notes.exportMarkdown(episodeId ? { episodeId } : {}), { silentError: true })
    if (result && !result.canceled && result.path) {
      app.toast('success', t('notes.exported', { n: result.count, path: result.path }))
    }
  }

  const renderCard = (note: Note): JSX.Element => (
    <article key={note.id} className="note-card">
      <button className="note-time" onClick={() => jump(note)} title={t('notes.seek')}>
        {formatDuration(note.positionSec, locale)}
      </button>
      <div className="note-body">
        {note.quoteText ? (
          <blockquote className="note-quote">
            {note.quoteText}
            {isQuoteStale(note) ? <span className="chip chip-static chip-warn">{t('notes.quoteStale')}</span> : null}
          </blockquote>
        ) : null}
        <p className="note-text">{note.text}</p>
        <div className="note-meta">
          {note.tags.map((tag) => (
            <span key={tag} className="chip chip-static chip-tag">
              #{tag}
            </span>
          ))}
          <span className="muted small">{formatRelativeDate(note.createdAt, Date.now(), locale)}</span>
        </div>
      </div>
      <div className="note-actions">
        <button className="icon-button" onClick={() => setShareTarget(note)} title={t('card.title')}>
          <Icon name="external" size={14} /> {t('card.title')}
        </button>
        <button className="icon-button" onClick={() => setEditing(note)} title={t('notes.edit')}>
          <Icon name="settings" size={14} />
        </button>
        <button className="icon-button" onClick={() => setDeleteTarget(note)} title={t('notes.delete')}>
          <Icon name="trash" size={14} />
        </button>
      </div>
    </article>
  )

  return (
    <div className="view notes-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('notes.title')}</h1>
          <p className="view-subtitle">{t('notes.count', { n: notes.length })}</p>
        </div>
        <div className="header-actions">
          <div className="episode-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              placeholder={t('notes.searchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
              spellCheck={false}
            />
          </div>
          {allTags.length > 0 ? (
            <select aria-label={t('notes.allTags')} value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
              <option value="">{t('notes.allTags')}</option>
              {allTags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
          ) : null}
          <button className="ghost-button" disabled={notes.length === 0} onClick={() => void exportObsidian()}>
            <Icon name="note" size={15} />
            {t('notes.exportObsidian')}
          </button>
          <button className="ghost-button" disabled={notes.length === 0} onClick={() => void exportMarkdown()}>
            <Icon name="external" size={15} />
            {t('notes.export')}
          </button>
        </div>
      </header>

      {currentNotes.length > 0 ? (
        <section className="notes-current">
          <div className="section-head">
            <h2 className="section-title">{t('notes.currentSegment')}</h2>
            <span className="muted small">{t('notes.withinFiveSeconds')}</span>
          </div>
          {currentNotes.map((note) => renderCard(note))}
        </section>
      ) : null}

      {notes.length === 0 ? (
        <div className="empty-state">
          <Icon name="note" size={40} />
          <p>{t('notes.empty')}</p>
          <p className="muted small">{t('notes.emptyHint')}</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="empty-state">
          <Icon name="search" size={32} />
          <p>{t('notes.noMatches')}</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.episodeId} className="notes-group">
            <div className="section-head">
              <div>
                <h2 className="section-title">
                  {group.episode ? group.episode.title : t('notes.sourceUnavailable')}
                </h2>
                <span className="muted small">
                  {group.podcast?.title ?? ''}
                  {!group.episode ? ` · ${t('notes.sourceUnavailable')}` : ''}
                </span>
              </div>
              <div className="header-actions">
                <button className="ghost-button small" onClick={() => void exportMarkdown(group.episodeId)}>
                  {t('notes.exportEpisode')}
                </button>
                {group.episode ? (
                  <button className="ghost-button small" onClick={() => jump(group.notes[0])}>
                    {t('notes.playFromFirst')}
                  </button>
                ) : null}
              </div>
            </div>
            {group.notes.map((note) => renderCard(note))}
          </section>
        ))
      )}

      <NoteDialog
        open={editing !== null}
        episodeId={editing?.episodeId ?? ''}
        initialPosition={editing?.positionSec ?? 0}
        note={editing}
        onClose={() => setEditing(null)}
      />

      {shareTarget ? <ShareCardDialog note={shareTarget} onClose={() => setShareTarget(null)} /> : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('notes.delete')}
        message={t('notes.deleteConfirm')}
        danger
        confirmLabel={t('notes.delete')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void removeNote()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
