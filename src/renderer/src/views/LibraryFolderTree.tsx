import { useState, type DragEvent } from 'react'
import type { Folder, Podcast } from '@shared/contracts'
import { useI18n } from '../hooks/useI18n'
import { PodcastCard } from '../components/PodcastCards'
import { Icon } from '../components/Icons'

/**
 * 订阅库分组树 + 手动拖拽（REQ-02-002 / KI-010）。
 *
 * 交互约定：
 * - 手动排序模式下，拖动节目卡片可在同一分组内调整顺序；
 * - 任意模式下，把节目拖到分组标题上 = 移入该分组；拖到「未分组」标题 = 移出分组；
 * - 拖动分组标题到另一个分组标题上 = 在目标分组之后重排（同父级）。
 */

export interface LibraryFolderTreeProps {
  folders: Folder[]
  podcasts: Podcast[]
  unplayedByPodcast: Map<string, number>
  /** 仅手动排序模式允许节目拖动排序。 */
  manualMode: boolean
  onOpenPodcast: (podcast: Podcast) => void
  onCreateSubfolder: (parentId: string) => void
  onRenameFolder: (folder: Folder) => void
  onDeleteFolder: (folder: Folder) => void
  onToggleCollapsed: (folder: Folder) => void
  onReorderPodcasts: (folderId: string | null, podcastIds: string[]) => void
  onAssignPodcast: (podcastId: string, folderId: string | null) => void
  onReorderFolder: (folderId: string, parentId: string | null, toIndex: number) => void
}

type DragState = { kind: 'podcast'; id: string } | { kind: 'folder'; id: string } | null

const UNGROUPED_KEY = 'ungrouped'

export function LibraryFolderTree({
  folders,
  podcasts,
  unplayedByPodcast,
  manualMode,
  onOpenPodcast,
  onCreateSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onToggleCollapsed,
  onReorderPodcasts,
  onAssignPodcast,
  onReorderFolder
}: LibraryFolderTreeProps): JSX.Element {
  const { t } = useI18n()
  const [drag, setDrag] = useState<DragState>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)

  const roots = folders
    .filter((folder) => !folder.parentId || !folders.some((item) => item.id === folder.parentId))
    .sort((a, b) => a.sortIndex - b.sortIndex)
  const ungrouped = podcasts.filter(
    (podcast) => !podcast.folderId || !folders.some((folder) => folder.id === podcast.folderId)
  )

  const clearDrag = (): void => {
    setDrag(null)
    setDropKey(null)
  }

  const beginPodcastDrag = (event: DragEvent, podcast: Podcast): void => {
    if (!manualMode) return
    setDrag({ kind: 'podcast', id: podcast.id })
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/x-shiyin-podcast', podcast.id)
  }

  const beginFolderDrag = (event: DragEvent, folder: Folder): void => {
    setDrag({ kind: 'folder', id: folder.id })
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/x-shiyin-folder', folder.id)
  }

  const dropOnPodcast = (event: DragEvent, target: Podcast): void => {
    if (!drag || drag.kind !== 'podcast' || drag.id === target.id) return
    event.preventDefault()
    const dragged = podcasts.find((podcast) => podcast.id === drag.id)
    if (!dragged) return
    if (dragged.folderId !== target.folderId) {
      onAssignPodcast(dragged.id, target.folderId ?? null)
    } else {
      const bucket = podcasts.filter((podcast) => (podcast.folderId ?? null) === (target.folderId ?? null))
      const ids = bucket.map((podcast) => podcast.id).filter((id) => id !== dragged.id)
      const targetIndex = ids.indexOf(target.id)
      ids.splice(targetIndex < 0 ? ids.length : targetIndex, 0, dragged.id)
      onReorderPodcasts(target.folderId ?? null, ids)
    }
    clearDrag()
  }

  const dropOnFolder = (event: DragEvent, folder: Folder | null): void => {
    if (!drag) return
    event.preventDefault()
    if (drag.kind === 'podcast') {
      onAssignPodcast(drag.id, folder?.id ?? null)
    } else if (drag.kind === 'folder' && folder && drag.id !== folder.id) {
      const siblings = folders
        .filter((item) => item.parentId === folder.parentId && item.id !== drag.id)
        .sort((a, b) => a.sortIndex - b.sortIndex)
      const index = siblings.findIndex((item) => item.id === folder.id)
      onReorderFolder(drag.id, folder.parentId, index < 0 ? siblings.length : index + 1)
    }
    clearDrag()
  }

  const renderCard = (podcast: Podcast): JSX.Element => (
    <div
      key={podcast.id}
      className={`drag-item ${drag?.kind === 'podcast' && drag.id === podcast.id ? 'dragging' : ''} ${
        dropKey === `podcast:${podcast.id}` ? 'drop-target' : ''
      }`}
      draggable={manualMode}
      onDragStart={(event) => beginPodcastDrag(event, podcast)}
      onDragEnd={clearDrag}
      onDragOver={(event) => {
        if (!drag || drag.kind !== 'podcast') return
        event.preventDefault()
        setDropKey(`podcast:${podcast.id}`)
      }}
      onDragLeave={() => setDropKey((current) => (current === `podcast:${podcast.id}` ? null : current))}
      onDrop={(event) => dropOnPodcast(event, podcast)}
    >
      <PodcastCard
        podcast={podcast}
        unplayedCount={unplayedByPodcast.get(podcast.id) ?? 0}
        onOpen={() => onOpenPodcast(podcast)}
      />
    </div>
  )

  const renderFolder = (folder: Folder, depth: number): JSX.Element => {
    const children = folders
      .filter((item) => item.parentId === folder.id)
      .sort((a, b) => a.sortIndex - b.sortIndex)
    const direct = podcasts.filter((podcast) => podcast.folderId === folder.id)
    const total = countPodcasts(folder.id, folders, podcasts)
    const isDropActive = dropKey === `folder:${folder.id}`
    return (
      <section
        key={folder.id}
        className={`folder-section depth-${Math.min(depth, 4)} ${isDropActive ? 'folder-drop-active' : ''}`}
      >
        <div
          className="folder-head"
          draggable
          onDragStart={(event) => beginFolderDrag(event, folder)}
          onDragEnd={clearDrag}
          onDragOver={(event) => {
            if (!drag) return
            if (drag.kind === 'folder' && drag.id === folder.id) return
            event.preventDefault()
            setDropKey(`folder:${folder.id}`)
          }}
          onDragLeave={() => setDropKey((current) => (current === `folder:${folder.id}` ? null : current))}
          onDrop={(event) => dropOnFolder(event, folder)}
        >
          <button
            className={`folder-collapse ${folder.collapsed ? 'collapsed' : ''}`}
            onClick={() => onToggleCollapsed(folder)}
            aria-label={folder.collapsed ? '展开' : '折叠'}
          >
            <Icon name="chevron-down" size={15} />
          </button>
          <span className="folder-icon">
            <Icon name="folder" size={16} />
          </span>
          <span className="folder-name">{folder.name}</span>
          <span className="chip chip-static">{total}</span>
          {isDropActive ? <span className="drop-hint">{t('library.dropToFolder', { name: folder.name })}</span> : null}
          <details className="menu folder-menu">
            <summary className="icon-button menu-trigger" aria-label={t('common.more')}>
              <Icon name="more" size={16} />
            </summary>
            <div className="menu-panel" role="menu">
              <button role="menuitem" onClick={() => onCreateSubfolder(folder.id)}>
                {t('library.newSubfolder')}
              </button>
              <button role="menuitem" onClick={() => onRenameFolder(folder)}>
                {t('library.renameFolder')}
              </button>
              <button role="menuitem" onClick={() => onDeleteFolder(folder)}>
                {t('library.deleteFolder')}
              </button>
            </div>
          </details>
        </div>
        {folder.collapsed ? null : (
          <div className="folder-body">
            {children.map((child) => renderFolder(child, depth + 1))}
            {direct.length > 0 ? <div className="podcast-grid">{direct.map(renderCard)}</div> : null}
            {children.length === 0 && direct.length === 0 ? (
              <div
                className={`folder-empty-hint ${isDropActive ? 'drop-target' : ''}`}
                onDragOver={(event) => {
                  if (!drag) return
                  event.preventDefault()
                  setDropKey(`folder:${folder.id}`)
                }}
                onDrop={(event) => dropOnFolder(event, folder)}
              >
                {t('library.empty')}
              </div>
            ) : null}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="folder-tree">
      {roots.map((folder) => renderFolder(folder, 0))}
      {ungrouped.length > 0 ? (
        <section className={`folder-section ungrouped-section ${dropKey === UNGROUPED_KEY ? 'folder-drop-active' : ''}`}>
          <div
            className="folder-head"
            onDragOver={(event) => {
              if (!drag) return
              event.preventDefault()
              setDropKey(UNGROUPED_KEY)
            }}
            onDragLeave={() => setDropKey((current) => (current === UNGROUPED_KEY ? null : current))}
            onDrop={(event) => dropOnFolder(event, null)}
          >
            <Icon name="library" size={16} />
            <span className="folder-name">{t('library.ungrouped')}</span>
            <span className="chip chip-static">{ungrouped.length}</span>
            {dropKey === UNGROUPED_KEY ? <span className="drop-hint">{t('library.ungrouped')}</span> : null}
          </div>
          <div className="folder-body">
            <div className="podcast-grid">{ungrouped.map(renderCard)}</div>
          </div>
        </section>
      ) : null}
    </div>
  )
}

function countPodcasts(folderId: string, folders: Folder[], podcasts: Podcast[]): number {
  const ids = new Set<string>([folderId])
  let changed = true
  while (changed) {
    changed = false
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id)
        changed = true
      }
    }
  }
  return podcasts.filter((podcast) => podcast.folderId && ids.has(podcast.folderId)).length
}
