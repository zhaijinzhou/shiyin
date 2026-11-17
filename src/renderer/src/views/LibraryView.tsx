import { useEffect, useMemo, useState } from 'react'
import type { Episode, Folder, Podcast, SortMode } from '@shared/contracts'
import { CAPABILITY_FILTERS, filterPodcastsByCapability, type CapabilityFilter } from '@shared/library-filter'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { PodcastCard } from '../components/PodcastCards'
import { LibraryFolderTree } from './LibraryFolderTree'
import { CoverImage } from '../components/CoverImage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

const SORT_OPTIONS: Array<{ value: SortMode; labelKey: string }> = [
  { value: 'manual', labelKey: 'library.sort.manual' },
  { value: 'recent', labelKey: 'library.sort.recent' },
  { value: 'unplayed', labelKey: 'library.sort.unplayed' }
]

/** 订阅库（REQ-02-001 / 02-002 分组 / 02-003 标签 / 02-008 排序 / 02-012 归档）。 */
export function LibraryView(): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const snapshot = app.snapshot
  const [refreshing, setRefreshing] = useState(false)
  const [tagFilter, setTagFilter] = useState<string>('')
  const [capability, setCapability] = useState<CapabilityFilter>('all')
  const [folderDialog, setFolderDialog] = useState<
    | { mode: 'create'; parentId: string | null; name: string }
    | { mode: 'rename'; folderId: string; name: string }
    | null
  >(null)
  const [deleteTarget, setDeleteTarget] = useState<Folder | null>(null)

  const episodes = snapshot?.episodes ?? []
  const folders = useMemo(
    () => [...(snapshot?.folders ?? [])].sort((a, b) => a.sortIndex - b.sortIndex),
    [snapshot?.folders]
  )

  const unplayedByPodcast = useMemo(() => {
    const map = new Map<string, number>()
    for (const episode of episodes) {
      if (episode.progress?.completed || episode.archived) continue
      map.set(episode.podcastId, (map.get(episode.podcastId) ?? 0) + 1)
    }
    return map
  }, [episodes])

  const podcastsSorted = useMemo<Podcast[]>(() => {
    const list = [...(snapshot?.podcasts ?? [])]
    const mode = snapshot?.settings.librarySort ?? 'recent'
    if (mode === 'recent') list.sort((a, b) => b.lastEpisodeAt - a.lastEpisodeAt)
    else if (mode === 'unplayed') {
      list.sort((a, b) => (unplayedByPodcast.get(b.id) ?? 0) - (unplayedByPodcast.get(a.id) ?? 0))
    } else list.sort((a, b) => a.sortIndex - b.sortIndex)
    return list
  }, [snapshot?.podcasts, snapshot?.settings.librarySort, unplayedByPodcast])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const podcast of snapshot?.podcasts ?? []) for (const tag of podcast.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [snapshot?.podcasts])

  const visiblePodcasts = useMemo(() => {
    const byTag = tagFilter ? podcastsSorted.filter((podcast) => podcast.tags.includes(tagFilter)) : podcastsSorted
    return filterPodcastsByCapability(byTag, episodes, capability)
  }, [podcastsSorted, tagFilter, capability, episodes])


  // 深链：?capability=chapters|transcripts|funding（截图/调试用）
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('capability')
    if (param && (CAPABILITY_FILTERS as string[]).includes(param)) {
      setCapability(param as CapabilityFilter)
    }
  }, [])

  const refreshAll = async (): Promise<void> => {
    setRefreshing(true)
    const result = await app.runTask(() => api.feed.refresh(undefined), { silentError: true })
    setRefreshing(false)
    if (!result) return
    if (result.failed.length > 0) app.toast('error', t('toast.refreshFailed', { n: result.failed.length }))
    else app.toast('success', t('toast.refreshed', { n: result.newEpisodes }))
  }

  const submitFolderDialog = async (): Promise<void> => {
    if (!folderDialog) return
    const name = folderDialog.name.trim()
    if (!name) return
    const dialog = folderDialog
    setFolderDialog(null)
    try {
      if (dialog.mode === 'create') {
        await api.folders.create({ name, parentId: dialog.parentId })
        app.toast('success', t('library.folderCreated', { name }))
      } else {
        await api.folders.rename({ folderId: dialog.folderId, name })
      }
    } catch (error) {
      app.notifyError(error)
    }
  }

  const confirmDeleteFolder = async (): Promise<void> => {
    if (!deleteTarget) return
    const folder = deleteTarget
    setDeleteTarget(null)
    const done = await app.runTask(() => api.folders.remove({ folderId: folder.id }), {
      successToast: t('library.folderDeleted')
    })
    if (done === undefined) return
  }

  const hasFolders = folders.length > 0
  const manualMode = (snapshot?.settings.librarySort ?? 'recent') === 'manual'
  const totalPodcasts = podcastsSorted.length

  return (
    <div className="view library-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('library.title')}</h1>
          <p className="view-subtitle">
            {totalPodcasts > 0
              ? t('sidebar.summary', { p: totalPodcasts, e: snapshot?.stats.episodeCount ?? 0 })
              : t('app.tagline')}
          </p>
        </div>
        <div className="header-actions">
          <label className="select-wrap" title={t('library.capability')}>
            <span className="select-label">{t('library.capability')}</span>
            <select value={capability} onChange={(event) => setCapability(event.target.value as CapabilityFilter)}>
              {CAPABILITY_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {t(`library.capability.${value}`)}
                </option>
              ))}
            </select>
          </label>
          {allTags.length > 0 ? (
            <label className="select-wrap" title={t('library.allTags')}>
              <span className="select-label">{t('podcast.tags')}</span>
              <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                <option value="">{t('library.allTags')}</option>
                {allTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="select-wrap" title={t('common.sort')}>
            <span className="select-label">{t('common.sort')}</span>
            <select
              value={snapshot?.settings.librarySort ?? 'recent'}
              onChange={(event) =>
                void app.runTask(() => api.subscriptions.setSort(event.target.value as SortMode), { silentError: true })
              }
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <button className="ghost-button" onClick={() => setFolderDialog({ mode: 'create', parentId: null, name: '' })}>
            <Icon name="folder" size={16} />
            {t('library.newFolder')}
          </button>
          <button className="ghost-button" onClick={() => void refreshAll()} disabled={refreshing || totalPodcasts === 0}>
            <Icon name="refresh" size={16} className={refreshing ? 'spin' : ''} />
            {refreshing ? t('library.refreshing') : t('library.refreshAll')}
          </button>
          <button className="primary-button" onClick={() => app.navigate({ name: 'discover' })}>
            <Icon name="plus" size={16} />
            {t('nav.discover')}
          </button>
        </div>
      </header>

      {totalPodcasts === 0 ? (
        <div className="empty-state">
          <Icon name="library" size={40} />
          <p>{t('library.empty')}</p>
          <button className="primary-button" onClick={() => app.navigate({ name: 'discover' })}>
            {t('library.emptyCta')}
          </button>
        </div>
      ) : capability !== 'all' && visiblePodcasts.length === 0 ? (
        <div className="empty-state">
          <Icon name="discover" size={40} />
          <p>{t('library.capabilityEmpty')}</p>
          <button className="ghost-button small" onClick={() => setCapability('all')}>
            {t('library.capabilityClear')}
          </button>
        </div>
      ) : tagFilter ? (
        <section>
          <div className="section-head">
            <h2 className="section-title">{t('library.filteredByTag', { tag: tagFilter })}</h2>
            <button className="ghost-button small" onClick={() => setTagFilter('')}>
              {t('library.clearTagFilter')}
            </button>
          </div>
          <div className="podcast-grid">
            {visiblePodcasts.map((podcast) => (
              <PodcastCard
                key={podcast.id}
                podcast={podcast}
                unplayedCount={unplayedByPodcast.get(podcast.id) ?? 0}
                onOpen={() => app.navigate({ name: 'podcast', podcastId: podcast.id })}
              />
            ))}
          </div>
        </section>
      ) : (
        <>
          {manualMode ? (
            <div className="manual-hint">
              <Icon name="queue" size={14} />
              {t('library.manualHint')}
            </div>
          ) : null}

          <LibraryFolderTree
            folders={folders}
            podcasts={visiblePodcasts}
            unplayedByPodcast={unplayedByPodcast}
            manualMode={manualMode}
            onOpenPodcast={(podcast) => app.navigate({ name: 'podcast', podcastId: podcast.id })}
            onCreateSubfolder={(parentId) => setFolderDialog({ mode: 'create', parentId, name: '' })}
            onRenameFolder={(target) => setFolderDialog({ mode: 'rename', folderId: target.id, name: target.name })}
            onDeleteFolder={(target) => setDeleteTarget(target)}
            onToggleCollapsed={(folder) =>
              void app.runTask(
                () => api.folders.toggleCollapsed({ folderId: folder.id, collapsed: !folder.collapsed }),
                { silentError: true }
              )
            }
            onReorderPodcasts={(folderId, podcastIds) =>
              void app.runTask(() => api.subscriptions.reorderInFolder({ folderId, podcastIds }), { silentError: true })
            }
            onAssignPodcast={(podcastId, folderId) =>
              void app.runTask(() => api.folders.assign({ podcastId, folderId }), { silentError: true })
            }
            onReorderFolder={(folderId, parentId, toIndex) =>
              void app.runTask(() => api.folders.move({ folderId, parentId, toIndex }), { silentError: true })
            }
          />

          {visiblePodcasts.length === 0 ? (
            <div className="state-panel">
              <Icon name="folder" size={26} />
              <span>{t('podcast.episodeEmpty')}</span>
            </div>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={folderDialog !== null}
        title={folderDialog?.mode === 'rename' ? t('library.renameFolder') : t('library.newFolder')}
        confirmLabel={folderDialog?.mode === 'rename' ? t('common.save') : t('common.create')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void submitFolderDialog()}
        onCancel={() => setFolderDialog(null)}
      >
        <input
          className="dialog-input"
          type="text"
          autoFocus
          value={folderDialog?.name ?? ''}
          placeholder={t('library.folderNamePlaceholder')}
          onChange={(event) =>
            setFolderDialog((current) => (current ? { ...current, name: event.target.value } : current))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submitFolderDialog()
          }}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('library.deleteFolder')}
        message={t('library.deleteFolderConfirm', { name: deleteTarget?.name ?? '' })}
        danger
        confirmLabel={t('library.deleteFolder')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void confirmDeleteFolder()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* 继续收听：有进度且未听完的最近单集（REQ-03-012 断点续播入口） */}
      {!tagFilter && !hasFolders && continueEpisodesSection(episodes, snapshot?.podcasts ?? [], player, t)}
    </div>
  )
}

function continueEpisodesSection(
  episodes: Episode[],
  podcasts: Podcast[],
  player: { playEpisode: (episodeId: string) => void },
  t: (key: string, params?: Record<string, string | number>) => string
): JSX.Element | null {
  const titleById = new Map(podcasts.map((podcast) => [podcast.id, podcast.title]))
  const list = episodes
    .filter((episode) => episode.progress && !episode.progress.completed && episode.progress.positionSec > 30)
    .sort((a, b) => (b.progress?.lastPlayedAt ?? 0) - (a.progress?.lastPlayedAt ?? 0))
    .slice(0, 6)
  if (list.length === 0) return null
  return (
    <section>
      <div className="section-head">
        <h2 className="section-title">{t('library.continueTitle')}</h2>
        <span className="muted small">{t('library.continueHint')}</span>
      </div>
      <div className="continue-grid">
        {list.map((episode) => {
          const duration = episode.progress?.durationSec || episode.durationSec
          const percent = duration > 0 ? Math.min(100, ((episode.progress?.positionSec ?? 0) / duration) * 100) : 0
          return (
            <div key={episode.id} className="continue-card">
              <CoverImage src={episode.imageUrl} alt={episode.title} size={54} radius={10} />
              <div className="continue-body">
                <button className="continue-title" onClick={() => player.playEpisode(episode.id)} title={episode.title}>
                  {episode.title}
                </button>
                <span className="muted small">{titleById.get(episode.podcastId) ?? ''}</span>
                <div className="episode-progress">
                  <span className="episode-progress-fill" style={{ width: `${percent}%` }} />
                </div>
              </div>
              <button className="episode-play-button" onClick={() => player.playEpisode(episode.id)} aria-label={t('common.play')}>
                <Icon name="play" size={15} />
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
