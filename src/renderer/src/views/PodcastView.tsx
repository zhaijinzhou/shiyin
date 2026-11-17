import { useMemo, useState } from 'react'
import type { Episode, Folder } from '@shared/contracts'
import { LOCAL_IMPORT_PODCAST_ID } from '@shared/contracts'
import { formatRelativeDate } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { CoverImage } from '../components/CoverImage'
import { EpisodeRow } from '../components/EpisodeRow'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

type Filter = 'all' | 'unplayed' | 'starred' | 'archived'
const PAGE_SIZE = 120

/** 节目详情（REQ-01-008 / 01-005 / 02-010 / 02-012）。 */
export function PodcastView({ podcastId }: { podcastId: string }): JSX.Element {
  const app = useApp()
  const { t, locale } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const [episodeQuery, setEpisodeQuery] = useState('')
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [keepFiles, setKeepFiles] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [tagInput, setTagInput] = useState('')

  const podcast = app.snapshot?.podcasts.find((item) => item.id === podcastId)
  const folderOptions = useMemo(() => flattenFolders(app.snapshot?.folders ?? []), [app.snapshot?.folders])

  const episodes = useMemo<Episode[]>(() => {
    const all = (app.snapshot?.episodes ?? []).filter((episode) => episode.podcastId === podcastId)
    const query = episodeQuery.trim().toLowerCase()
    return all
      .filter((episode) => {
        // 默认隐藏已归档（KI-007 / REQ-02-012 AC-1）：仅「已归档」筛选可见
        if (filter !== 'archived' && episode.archived) return false
        if (filter === 'unplayed' && episode.progress?.completed) return false
        if (filter === 'starred' && !episode.starred) return false
        if (filter === 'archived' && !episode.archived) return false
        if (!query) return true
        return episode.title.toLowerCase().includes(query) || episode.description.toLowerCase().includes(query)
      })
      .sort((a, b) => (app.snapshot?.settings.episodeSortDesc === false ? a.pubDate - b.pubDate : b.pubDate - a.pubDate))
  }, [app.snapshot?.episodes, app.snapshot?.settings.episodeSortDesc, podcastId, filter, episodeQuery])

  if (!podcast) {
    return (
      <div className="view">
        <button className="ghost-button" onClick={() => app.back()}>
          <Icon name="chevron-left" size={16} />
          {t('podcast.back')}
        </button>
        <div className="empty-state">
          <Icon name="discover" size={36} />
          <p>{t('library.empty')}</p>
        </div>
      </div>
    )
  }

  const counts = {
    // 「全部」默认不含已归档（REQ-02-012 AC-1）；已归档只在对应筛选可见
    all: (app.snapshot?.episodes ?? []).filter((episode) => episode.podcastId === podcastId && !episode.archived).length,
    unplayed: (app.snapshot?.episodes ?? []).filter(
      (episode) => episode.podcastId === podcastId && !episode.progress?.completed && !episode.archived
    ).length,
    starred: (app.snapshot?.episodes ?? []).filter(
      (episode) => episode.podcastId === podcastId && episode.starred && !episode.archived
    ).length,
    archived: (app.snapshot?.episodes ?? []).filter((episode) => episode.podcastId === podcastId && episode.archived).length
  }

  const undownloadedFiltered = episodes.filter(
    (episode) => episode.download.state !== 'done' && episode.download.state !== 'downloading' && episode.audioUrl
  )

  const batchDownload = async (): Promise<void> => {
    if (undownloadedFiltered.length === 0) return
    const ids = undownloadedFiltered.map((episode) => episode.id)
    const done = await app.runTask(() => api.download.start({ episodeIds: ids }), {
      successToast: t('podcast.batchQueued', { n: ids.length })
    })
    if (done === undefined) return
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    const result = await app.runTask(() => api.feed.refresh(podcast.id), { silentError: true })
    setRefreshing(false)
    if (result) {
      if (result.failed.length > 0) app.notifyError(result.failed[0].error)
      else app.toast('success', t('toast.refreshed', { n: result.newEpisodes }))
    }
  }

  const unsubscribe = async (): Promise<void> => {
    setConfirmRemove(false)
    const done = await app.runTask(() => api.subscriptions.remove({ podcastId: podcast.id, keepFiles }), {
      successToast: t('toast.unsubscribed')
    })
    if (done !== undefined) app.back()
  }

  const updatePodcast = async (patch: Record<string, unknown>): Promise<void> => {
    await app.runTask(() => api.subscriptions.update({ podcastId: podcast.id, patch }), { silentError: true })
  }

  const saveTags = async (tags: string[]): Promise<void> => {
    await app.runTask(() => api.tags.set({ podcastId: podcast.id, tags }))
  }

  const addTag = (): void => {
    const value = tagInput.replace(/\s+/g, ' ').trim()
    if (!value) return
    setTagInput('')
    if (podcast.tags.some((tag) => tag.toLowerCase() === value.toLowerCase())) return
    void saveTags([...podcast.tags, value])
  }

  const removeTag = (tag: string): void => {
    void saveTags(podcast.tags.filter((item) => item !== tag))
  }

  const completedUnarchived = useMemo(
    () =>
      (app.snapshot?.episodes ?? []).filter(
        (episode) => episode.podcastId === podcastId && episode.progress?.completed && !episode.archived
      ).length,
    [app.snapshot?.episodes, podcastId]
  )

  const archivePlayed = async (): Promise<void> => {
    const result = await app.runTask(() => api.subscriptions.archivePlayed({ podcastId }), { silentError: true })
    if (!result) return
    if (result.archived > 0) {
      app.toast('success', t('podcast.bulkArchived', { n: result.archived }))
    }
    if (result.failed.length > 0) {
      app.toast('error', t('podcast.bulkArchiveFailed', { n: result.failed.length, reason: result.failed[0].error }))
    }
  }

  return (
    <div className="view podcast-view">
      <button className="back-button" onClick={() => app.back()}>
        <Icon name="chevron-left" size={16} />
        {t('podcast.back')}
      </button>

      <header className="podcast-hero">
        <CoverImage src={podcast.imageUrl} alt={podcast.title} size={148} radius={18} />
        <div className="podcast-hero-body">
          <h1 className="podcast-hero-title">{podcast.title}</h1>
          <p className="podcast-hero-author">{podcast.author || t('common.unknown')}</p>
          <div className="chip-row">
            <span className="chip chip-static">{t('podcast.episodeCount', { n: counts.all })}</span>
            {podcast.language ? <span className="chip chip-static">{podcast.language}</span> : null}
            {podcast.categories.slice(0, 3).map((category) => (
              <span key={category} className="chip chip-static">
                {category}
              </span>
            ))}
            {podcast.tags.map((tag) => (
              <span key={tag} className="chip chip-static chip-tag">
                #{tag}
              </span>
            ))}
            {podcast.podcasting2.chapters ? <span className="chip chip-static">{t('common.chapters')}</span> : null}
            {podcast.podcasting2.transcripts ? <span className="chip chip-static">{t('common.transcripts')}</span> : null}
            {podcast.failureCount >= 3 ? <span className="chip chip-static chip-warn">{t('library.badFeed')}</span> : null}
            {podcast.id === LOCAL_IMPORT_PODCAST_ID ? (
              <span className="chip chip-static">{t('podcast.localImportHint')}</span>
            ) : null}
          </div>
          <div className="podcast-hero-actions">
            {podcast.id !== LOCAL_IMPORT_PODCAST_ID ? (
              <>
                <button className="ghost-button" onClick={() => void refresh()} disabled={refreshing}>
                  <Icon name="refresh" size={16} className={refreshing ? 'spin' : ''} />
                  {refreshing ? t('library.refreshing') : t('common.refresh')}
                </button>
                <button className="ghost-button" onClick={() => setShowSettings((value) => !value)}>
                  <Icon name="settings" size={16} />
                  {t('podcast.settings')}
                </button>
                {completedUnarchived > 0 ? (
                  <button className="ghost-button" onClick={() => void archivePlayed()}>
                    <Icon name="archive" size={16} />
                    {t('podcast.bulkArchive', { n: completedUnarchived })}
                  </button>
                ) : null}
                {podcast.siteUrl ? (
                  <button className="ghost-button" onClick={() => void api.app.openExternal(podcast.siteUrl)}>
                    <Icon name="external" size={15} />
                    {t('podcast.website')}
                  </button>
                ) : null}
                {podcast.itunesId ? (
                  <button
                    className="ghost-button"
                    onClick={() => void api.app.openExternal(`https://podcasts.apple.com/podcast/id${podcast.itunesId}`)}
                  >
                    <Icon name="external" size={15} />
                    {t('podcast.itunes')}
                  </button>
                ) : null}
                <button className="ghost-button danger-ghost" onClick={() => setConfirmRemove(true)}>
                  {t('common.unsubscribe')}
                </button>
              </>
            ) : null}
          </div>
          <div className="podcast-meta-line">
            {podcast.id === LOCAL_IMPORT_PODCAST_ID
              ? t('podcast.localImportHint')
              : podcast.lastFetchedAt > 0
                ? t('library.lastUpdated', { time: formatRelativeDate(podcast.lastFetchedAt, Date.now(), locale) })
                : t('library.neverUpdated')}
            {podcast.lastError ? <span className="muted small"> · {podcast.lastError}</span> : null}
          </div>
        </div>
      </header>

      {showSettings ? (
        <section className="podcast-settings">
          <label className="field">
            <span>{t('podcast.refreshInterval')}</span>
            <select
              value={String(podcast.fetchIntervalMin)}
              onChange={(event) => void updatePodcast({ fetchIntervalMin: Number(event.target.value) })}
            >
              <option value="0">{t('podcast.followGlobal')}</option>
              <option value="15">{t('podcast.everyMinutes', { n: 15 })}</option>
              <option value="60">{t('podcast.hourly')}</option>
              <option value="360">{t('podcast.everyHours', { n: 6 })}</option>
              <option value="1440">{t('podcast.daily')}</option>
            </select>
          </label>
          <label className="field checkbox-field">
            <input
              type="checkbox"
              checked={podcast.autoDownload}
              onChange={(event) => void updatePodcast({ autoDownload: event.target.checked })}
            />
            <span>{t('podcast.autoDownloadNewEpisode')}</span>
          </label>
          <label className="field">
            <span>{t('podcast.autoDownloadRecent')}</span>
            <select
              value={String(podcast.autoDownloadLimit)}
              onChange={(event) => void updatePodcast({ autoDownloadLimit: Number(event.target.value) })}
              disabled={!podcast.autoDownload}
            >
              {[1, 2, 3, 5, 10].map((value) => (
                <option key={value} value={value}>
                  {t('podcast.episodeCount', { n: value })}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('podcast.folder')}</span>
            <select
              value={podcast.folderId ?? ''}
              onChange={(event) =>
                void app.runTask(() =>
                  api.folders.assign({ podcastId: podcast.id, folderId: event.target.value || null })
                )
              }
            >
              <option value="">{t('podcast.ungrouped')}</option>
              {folderOptions.map(({ folder, depth }) => (
                <option key={folder.id} value={folder.id}>
                  {`${'　'.repeat(depth)}${folder.name}`}
                </option>
              ))}
            </select>
          </label>
          <div className="field tag-field">
            <span>{t('podcast.tags')}</span>
            <div className="tag-editor">
              {podcast.tags.map((tag) => (
                <span key={tag} className="tag-chip">
                  {tag}
                  <button onClick={() => removeTag(tag)} aria-label={t('podcast.removeTag')} title={t('podcast.removeTag')}>
                    <Icon name="close" size={10} />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={tagInput}
                placeholder={t('podcast.addTag')}
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addTag()
                  }
                }}
                onBlur={addTag}
              />
            </div>
          </div>
        </section>
      ) : null}

      {podcast.description ? (
        <details className="podcast-description" open>
          <summary>{t('podcast.about')}</summary>
          <p>{podcast.description}</p>
        </details>
      ) : null}

      <section className="episodes-section">
        <div className="section-head">
          <div className="filter-tabs" role="tablist">
            {(
              [
                ['all', t('podcast.filterAll'), counts.all],
                ['unplayed', t('podcast.filterUnplayed'), counts.unplayed],
                ['starred', t('podcast.filterStarred'), counts.starred],
                ['archived', t('podcast.filterArchived'), counts.archived]
              ] as Array<[Filter, string, number]>
            ).map(([key, label, count]) => (
              <button
                key={key}
                role="tab"
                aria-selected={filter === key}
                className={`tab-button ${filter === key ? 'active' : ''}`}
                onClick={() => {
                  setFilter(key)
                  setVisible(PAGE_SIZE)
                }}
              >
                {label}
                <span className="tab-count">{count}</span>
              </button>
            ))}
          </div>
          <div className="episode-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={episodeQuery}
              placeholder={t('podcast.episodeSearch')}
              onChange={(event) => {
                setEpisodeQuery(event.target.value)
                setVisible(PAGE_SIZE)
              }}
              spellCheck={false}
            />
          </div>
          <button
            className="ghost-button small"
            disabled={undownloadedFiltered.length === 0}
            onClick={() => void batchDownload()}
            title={t('podcast.batchDownload', { n: undownloadedFiltered.length })}
          >
            <Icon name="downloads" size={15} />
            {t('podcast.batchDownload', { n: undownloadedFiltered.length })}
          </button>
        </div>

        {episodes.length === 0 ? (
          <div className="state-panel">
            <Icon name="queue" size={26} />
            <span>{counts.all === 0 ? t('podcast.noEpisodes') : t('podcast.episodeEmpty')}</span>
          </div>
        ) : (
          <div className="episode-list">
            {episodes.slice(0, visible).map((episode) => (
              <EpisodeRow key={episode.id} episode={episode} podcast={podcast} />
            ))}
            {episodes.length > visible ? (
              <button className="ghost-button load-more" onClick={() => setVisible((value) => value + PAGE_SIZE)}>
                {t('podcast.showMore', { n: episodes.length - visible })}
              </button>
            ) : null}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmRemove}
        title={t('podcast.unsubscribeTitle', { title: podcast.title })}
        message={t('podcast.unsubscribeMessage')}
        confirmLabel={t('common.unsubscribe')}
        cancelLabel={t('common.cancel')}
        danger
        onConfirm={() => void unsubscribe()}
        onCancel={() => setConfirmRemove(false)}
      >
        <label className="checkbox-field">
          <input type="checkbox" checked={keepFiles} onChange={(event) => setKeepFiles(event.target.checked)} />
          <span>{t('podcast.keepFiles')}</span>
        </label>
      </ConfirmDialog>
    </div>
  )
}

/** 展开分组树为「缩进列表」，供下拉选择使用。 */
function flattenFolders(folders: Folder[]): Array<{ folder: Folder; depth: number }> {
  const output: Array<{ folder: Folder; depth: number }> = []
  const byParent = new Map<string | null, Folder[]>()
  for (const folder of folders) {
    const key = folder.parentId ?? null
    const list = byParent.get(key) ?? []
    list.push(folder)
    byParent.set(key, list)
  }
  for (const list of byParent.values()) list.sort((a, b) => a.sortIndex - b.sortIndex)
  const walk = (parentId: string | null, depth: number): void => {
    if (depth > 6) return
    for (const folder of byParent.get(parentId) ?? []) {
      output.push({ folder, depth })
      walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return output
}
