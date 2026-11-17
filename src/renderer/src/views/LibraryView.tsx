import { useMemo, useState } from 'react'
import type { Episode, Folder, Podcast, SortMode } from '@shared/contracts'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { PodcastCard } from '../components/PodcastCards'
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

  const visiblePodcasts = useMemo(
    () => (tagFilter ? podcastsSorted.filter((podcast) => podcast.tags.includes(tagFilter)) : podcastsSorted),
    [podcastsSorted, tagFilter]
  )

  const ungrouped = useMemo(
    () => visiblePodcasts.filter((podcast) => !podcast.folderId || !folders.some((folder) => folder.id === podcast.folderId)),
    [visiblePodcasts, folders]
  )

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
          {hasFolders ? (
            <div className="folder-tree">
              {folders
                .filter((folder) => !folder.parentId || !folders.some((item) => item.id === folder.parentId))
                .map((folder) => (
                  <FolderSection
                    key={folder.id}
                    folder={folder}
                    depth={0}
                    allFolders={folders}
                    podcasts={visiblePodcasts}
                    unplayedByPodcast={unplayedByPodcast}
                    onCreateSubfolder={(parentId) => setFolderDialog({ mode: 'create', parentId, name: '' })}
                    onRename={(target) => setFolderDialog({ mode: 'rename', folderId: target.id, name: target.name })}
                    onDelete={(target) => setDeleteTarget(target)}
                    onOpenPodcast={(podcast) => app.navigate({ name: 'podcast', podcastId: podcast.id })}
                  />
                ))}
            </div>
          ) : null}

          {ungrouped.length > 0 ? (
            <section className="folder-section ungrouped-section">
              <div className="folder-head">
                <Icon name="library" size={16} />
                <span className="folder-name">{hasFolders ? t('library.ungrouped') : t('library.title')}</span>
                <span className="chip chip-static">{ungrouped.length}</span>
              </div>
              <div className="folder-body">
                <div className="podcast-grid">
                  {ungrouped.map((podcast) => (
                    <PodcastCard
                      key={podcast.id}
                      podcast={podcast}
                      unplayedCount={unplayedByPodcast.get(podcast.id) ?? 0}
                      onOpen={() => app.navigate({ name: 'podcast', podcastId: podcast.id })}
                    />
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          {hasFolders && visiblePodcasts.length === 0 ? (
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

interface FolderSectionProps {
  folder: Folder
  depth: number
  allFolders: Folder[]
  podcasts: Podcast[]
  unplayedByPodcast: Map<string, number>
  onCreateSubfolder: (parentId: string) => void
  onRename: (folder: Folder) => void
  onDelete: (folder: Folder) => void
  onOpenPodcast: (podcast: Podcast) => void
}

function FolderSection({
  folder,
  depth,
  allFolders,
  podcasts,
  unplayedByPodcast,
  onCreateSubfolder,
  onRename,
  onDelete,
  onOpenPodcast
}: FolderSectionProps): JSX.Element {
  const { t } = useI18n()
  const children = allFolders.filter((item) => item.parentId === folder.id)
  const direct = podcasts.filter((podcast) => podcast.folderId === folder.id)
  const totalCount = countPodcasts(folder.id, allFolders, podcasts)

  const toggle = (collapsed: boolean): void => {
    void api.folders.toggleCollapsed({ folderId: folder.id, collapsed }).catch(() => undefined)
  }

  return (
    <section className={`folder-section depth-${Math.min(depth, 4)}`}>
      <div className="folder-head">
        <button
          className={`folder-collapse ${folder.collapsed ? 'collapsed' : ''}`}
          onClick={() => toggle(!folder.collapsed)}
          aria-label={folder.collapsed ? '展开' : '折叠'}
        >
          <Icon name="chevron-down" size={15} />
        </button>
        <span className="folder-icon">
          <Icon name="folder" size={16} />
        </span>
        <span className="folder-name">{folder.name}</span>
        <span className="chip chip-static">{totalCount}</span>
        <details className="menu folder-menu">
          <summary className="icon-button menu-trigger" aria-label={t('common.more')}>
            <Icon name="more" size={16} />
          </summary>
          <div className="menu-panel" role="menu">
            <button role="menuitem" onClick={() => onCreateSubfolder(folder.id)}>
              {t('library.newSubfolder')}
            </button>
            <button role="menuitem" onClick={() => onRename(folder)}>
              {t('library.renameFolder')}
            </button>
            <button role="menuitem" onClick={() => onDelete(folder)}>
              {t('library.deleteFolder')}
            </button>
          </div>
        </details>
      </div>
      {folder.collapsed ? null : (
        <div className="folder-body">
          {children.map((child) => (
            <FolderSection
              key={child.id}
              folder={child}
              depth={depth + 1}
              allFolders={allFolders}
              podcasts={podcasts}
              unplayedByPodcast={unplayedByPodcast}
              onCreateSubfolder={onCreateSubfolder}
              onRename={onRename}
              onDelete={onDelete}
              onOpenPodcast={onOpenPodcast}
            />
          ))}
          {direct.length > 0 ? (
            <div className="podcast-grid">
              {direct.map((podcast) => (
                <PodcastCard
                  key={podcast.id}
                  podcast={podcast}
                  unplayedCount={unplayedByPodcast.get(podcast.id) ?? 0}
                  onOpen={() => onOpenPodcast(podcast)}
                />
              ))}
            </div>
          ) : null}
          {children.length === 0 && direct.length === 0 ? (
            <div className="folder-empty-hint">{t('library.empty')}</div>
          ) : null}
        </div>
      )}
    </section>
  )
}

function countPodcasts(folderId: string, allFolders: Folder[], podcasts: Podcast[]): number {
  const ids = new Set<string>([folderId])
  let changed = true
  while (changed) {
    changed = false
    for (const folder of allFolders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id)
        changed = true
      }
    }
  }
  return podcasts.filter((podcast) => podcast.folderId && ids.has(podcast.folderId)).length
}
