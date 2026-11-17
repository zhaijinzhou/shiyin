import { useMemo, useState } from 'react'
import type { Episode, PlaylistRules } from '@shared/contracts'
import { defaultPlaylistRules } from '@shared/contracts'
import { evaluateSmartPlaylist } from '@shared/playlist'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { EpisodeRow } from '../components/EpisodeRow'
import { PlaylistRuleEditor } from '../components/PlaylistRuleEditor'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'
import { summaryChips } from './PlaylistsView'

/**
 * 播放列表详情（REQ-02-010 智能 / REQ-02-011 手动）。
 * - 智能：实时求值规则；
 * - 手动：按保存顺序展示 + 拖拽排序、移出、导出 M3U / 复制分享文本。
 */
export function PlaylistView({ playlistId }: { playlistId: string }): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [dragId, setDragId] = useState<string | null>(null)
  const snapshot = app.snapshot
  const ordered = useMemo(
    () => [...(snapshot?.playlists ?? [])].sort((a, b) => a.sortIndex - b.sortIndex),
    [snapshot?.playlists]
  )
  const playlist =
    playlistId === 'first'
      ? ordered[0]
      : playlistId === 'manual-first'
        ? ordered.find((item) => item.kind === 'manual')
        : ordered.find((item) => item.id === playlistId)
  const folders = snapshot?.folders ?? []
  const podcasts = snapshot?.podcasts ?? []
  const episodes = snapshot?.episodes ?? []
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const podcast of podcasts) for (const tag of podcast.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [podcasts])

  const smartMatches = useMemo(
    () =>
      playlist && playlist.kind === 'smart'
        ? evaluateSmartPlaylist(playlist.rules ?? defaultPlaylistRules(), { episodes, podcasts, folders })
        : [],
    [playlist, episodes, podcasts, folders]
  )

  const manualEpisodes = useMemo<Episode[]>(() => {
    if (!playlist || playlist.kind !== 'manual') return []
    const byId = new Map(episodes.map((episode) => [episode.id, episode]))
    return playlist.episodeIds.map((id) => byId.get(id)).filter((episode): episode is Episode => Boolean(episode))
  }, [playlist, episodes])

  const items: Episode[] = playlist?.kind === 'manual' ? manualEpisodes : smartMatches
  const folderName = (id: string): string => folders.find((folder) => folder.id === id)?.name ?? id

  if (!playlist) {
    return (
      <div className="view">
        <button className="ghost-button" onClick={() => app.navigate({ name: 'playlists' })}>
          <Icon name="chevron-left" size={16} />
          {t('playlists.back')}
        </button>
        <div className="empty-state">
          <Icon name="playlist" size={36} />
          <p>{t('playlists.empty')}</p>
        </div>
      </div>
    )
  }

  const saveRules = async (name: string, rules: PlaylistRules): Promise<void> => {
    setEditing(false)
    await app.runTask(() => api.playlists.update({ playlistId: playlist.id, name, rules }), {
      successToast: t('playlists.saved')
    })
  }

  const saveRename = async (): Promise<void> => {
    const name = renameValue.trim()
    setRenaming(false)
    if (!name) return
    await app.runTask(() => api.playlists.update({ playlistId: playlist.id, name }), {
      successToast: t('playlists.saved')
    })
  }

  const playAll = async (): Promise<void> => {
    if (items.length === 0) return
    const ids = items.map((episode) => episode.id)
    await app.runTask(() => api.queue.add({ episodeIds: ids, position: 'end' }), {
      successToast: t('playlists.addedToQueue', { n: ids.length })
    })
    player.playEpisode(ids[0])
  }

  const removeEpisode = async (episodeId: string): Promise<void> => {
    await app.runTask(() => api.playlists.removeEpisode({ playlistId: playlist.id, episodeId }), { silentError: true })
  }

  const reorder = async (fromId: string, toId: string): Promise<void> => {
    if (playlist.kind !== 'manual' || fromId === toId) return
    const ids = manualEpisodes.map((episode) => episode.id)
    const from = ids.indexOf(fromId)
    const to = ids.indexOf(toId)
    if (from < 0 || to < 0) return
    ids.splice(from, 1)
    ids.splice(to, 0, fromId)
    await app.runTask(() => api.playlists.reorder({ playlistId: playlist.id, episodeIds: ids }), { silentError: true })
  }

  const exportM3u = async (): Promise<void> => {
    const result = await app.runTask(() => api.playlists.exportM3u({ playlistId: playlist.id }), { silentError: true })
    if (result && !result.canceled && result.path) {
      app.toast('success', t('playlists.exported', { n: result.count, path: result.path }))
    }
  }

  const copyShareText = async (): Promise<void> => {
    const count = await app.runTask(() => api.playlists.copyShareText({ playlistId: playlist.id }), { silentError: true })
    if (typeof count === 'number') app.toast('success', t('playlists.copied', { n: count }))
  }

  return (
    <div className="view playlist-view">
      <button className="back-button" onClick={() => app.navigate({ name: 'playlists' })}>
        <Icon name="chevron-left" size={16} />
        {t('playlists.back')}
      </button>

      <header className="view-header">
        <div>
          <h1 className="view-title">{playlist.name}</h1>
          <p className="view-subtitle">
            <span className={`badge ${playlist.kind === 'manual' ? '' : 'badge-accent'}`}>
              {playlist.kind === 'manual' ? t('playlists.kind.manual') : t('playlists.kind.smart')}
            </span>{' '}
            {t('playlists.matches', { n: items.length })}
            {playlist.kind === 'manual' ? ` · ${t('playlists.manualHint')}` : ''}
          </p>
          {playlist.kind === 'smart' ? (
            <div className="chip-row playlist-chip-row">
              {summaryChips(playlist.rules ?? defaultPlaylistRules(), t, folderName).map((chip) => (
                <span key={chip} className="chip chip-static">
                  {chip}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="header-actions">
          <button className="primary-button" disabled={items.length === 0} onClick={() => void playAll()}>
            <Icon name="play" size={15} />
            {t('playlists.playAll')}
          </button>
          {playlist.kind === 'smart' ? (
            <button className="ghost-button" onClick={() => setEditing(true)}>
              <Icon name="settings" size={15} />
              {t('playlists.edit')}
            </button>
          ) : (
            <>
              <button
                className="ghost-button"
                onClick={() => {
                  setRenameValue(playlist.name)
                  setRenaming(true)
                }}
              >
                <Icon name="settings" size={15} />
                {t('playlists.rename')}
              </button>
              <button className="ghost-button" onClick={() => void exportM3u()}>
                <Icon name="downloads" size={15} />
                {t('playlists.export')}
              </button>
              <button className="ghost-button" onClick={() => void copyShareText()}>
                <Icon name="external" size={15} />
                {t('playlists.copyText')}
              </button>
            </>
          )}
        </div>
      </header>

      {items.length === 0 ? (
        <div className="empty-state">
          <Icon name="playlist" size={36} />
          <p>{playlist.kind === 'manual' ? t('playlists.manualEmpty') : t('playlists.noMatches')}</p>
          {playlist.kind === 'smart' ? (
            <button className="ghost-button" onClick={() => setEditing(true)}>
              {t('playlists.edit')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="episode-list">
          {items.map((episode) =>
            playlist.kind === 'manual' ? (
              <div
                key={episode.id}
                className={`drag-item ${dragId === episode.id ? 'dragging' : ''}`}
                draggable
                onDragStart={(event) => {
                  setDragId(episode.id)
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onDragEnd={() => setDragId(null)}
                onDragOver={(event) => {
                  if (dragId) event.preventDefault()
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (dragId) void reorder(dragId, episode.id)
                  setDragId(null)
                }}
              >
                <EpisodeRow
                  episode={episode}
                  podcast={podcasts.find((item) => item.id === episode.podcastId)}
                  showPodcast
                  onOpenPodcast={() => app.navigate({ name: 'podcast', podcastId: episode.podcastId })}
                  extraMenuItems={
                    <button role="menuitem" onClick={() => void removeEpisode(episode.id)}>
                      {t('playlists.removeFrom')}
                    </button>
                  }
                />
              </div>
            ) : (
              <EpisodeRow
                key={episode.id}
                episode={episode}
                podcast={podcasts.find((item) => item.id === episode.podcastId)}
                showPodcast
                onOpenPodcast={() => app.navigate({ name: 'podcast', podcastId: episode.podcastId })}
              />
            )
          )}
        </div>
      )}

      {playlist.kind === 'smart' ? (
        <PlaylistRuleEditor
          open={editing}
          title={t('playlists.edit')}
          initialName={playlist.name}
          initialRules={playlist.rules ?? defaultPlaylistRules()}
          folders={folders}
          allTags={allTags}
          onSubmit={(name, rules) => void saveRules(name, rules)}
          onCancel={() => setEditing(false)}
        />
      ) : null}

      <ConfirmDialog
        open={renaming}
        title={t('playlists.rename')}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void saveRename()}
        onCancel={() => setRenaming(false)}
      >
        <input
          className="dialog-input"
          type="text"
          autoFocus
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveRename()
          }}
        />
      </ConfirmDialog>
    </div>
  )
}
