import { useMemo, useState } from 'react'
import type { Playlist, PlaylistRules } from '@shared/contracts'
import { defaultPlaylistRules } from '@shared/contracts'
import { evaluateSmartPlaylist } from '@shared/playlist'
import { formatDuration } from '@shared/media'
import { useApp } from '../state/AppProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { PlaylistRuleEditor } from '../components/PlaylistRuleEditor'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icons'

type EditorState = { mode: 'create' } | { mode: 'edit'; playlistId: string } | null

/** 播放列表总览（REQ-02-010 智能 / REQ-02-011 手动）。 */
export function PlaylistsView(): JSX.Element {
  const app = useApp()
  const { t } = useI18n()
  const [editor, setEditor] = useState<EditorState>(null)
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null)
  const [nameDialog, setNameDialog] = useState<{ mode: 'create-manual' | 'rename'; playlistId?: string; name: string } | null>(
    null
  )
  const snapshot = app.snapshot
  const playlists = useMemo(
    () => [...(snapshot?.playlists ?? [])].sort((a, b) => a.sortIndex - b.sortIndex),
    [snapshot?.playlists]
  )
  const folders = snapshot?.folders ?? []
  const podcasts = snapshot?.podcasts ?? []
  const episodes = snapshot?.episodes ?? []
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const podcast of podcasts) for (const tag of podcast.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [podcasts])

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const playlist of playlists) {
      if (playlist.kind === 'manual') {
        map.set(playlist.id, playlist.episodeIds.filter((id) => episodes.some((episode) => episode.id === id)).length)
      } else {
        map.set(
          playlist.id,
          evaluateSmartPlaylist(playlist.rules ?? defaultPlaylistRules(), { episodes, podcasts, folders }).length
        )
      }
    }
    return map
  }, [playlists, episodes, podcasts, folders])

  const editingPlaylist =
    editor?.mode === 'edit' ? playlists.find((item) => item.id === editor.playlistId) : undefined
  const folderName = (id: string): string => folders.find((folder) => folder.id === id)?.name ?? id

  const submitSmart = async (name: string, rules: PlaylistRules): Promise<void> => {
    const current = editor
    setEditor(null)
    if (!current) return
    if (current.mode === 'create') {
      const created = await app.runTask(() => api.playlists.create({ name, kind: 'smart', rules }), {
        successToast: t('playlists.created', { name })
      })
      if (created) app.navigate({ name: 'playlist', playlistId: created.id })
    } else {
      await app.runTask(() => api.playlists.update({ playlistId: current.playlistId, name, rules }), {
        successToast: t('playlists.saved')
      })
    }
  }

  const submitNameDialog = async (): Promise<void> => {
    const dialog = nameDialog
    if (!dialog) return
    const name = dialog.name.trim()
    if (!name) return
    setNameDialog(null)
    if (dialog.mode === 'create-manual') {
      const created = await app.runTask(() => api.playlists.create({ name, kind: 'manual', episodeIds: [] }), {
        successToast: t('playlists.created', { name })
      })
      if (created) app.navigate({ name: 'playlist', playlistId: created.id })
    } else if (dialog.playlistId) {
      await app.runTask(() => api.playlists.update({ playlistId: dialog.playlistId as string, name }), {
        successToast: t('playlists.saved')
      })
    }
  }

  const remove = async (): Promise<void> => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    await app.runTask(() => api.playlists.remove({ playlistId: target.id }), { successToast: t('playlists.deleted') })
  }

  return (
    <div className="view playlists-view">
      <header className="view-header">
        <div>
          <h1 className="view-title">{t('playlists.title')}</h1>
          <p className="view-subtitle">{t('playlists.total', { n: playlists.length })}</p>
        </div>
        <div className="header-actions">
          <details className="menu">
            <summary className="primary-button">
              <Icon name="plus" size={16} />
              {t('playlists.new')}
            </summary>
            <div className="menu-panel" role="menu">
              <button role="menuitem" onClick={() => setEditor({ mode: 'create' })}>
                {t('playlists.newSmart')}
              </button>
              <button role="menuitem" onClick={() => setNameDialog({ mode: 'create-manual', name: '' })}>
                {t('playlists.newManual')}
              </button>
            </div>
          </details>
        </div>
      </header>

      {playlists.length === 0 ? (
        <div className="empty-state">
          <Icon name="playlist" size={40} />
          <p>{t('playlists.empty')}</p>
          <div className="button-row">
            <button className="primary-button" onClick={() => setEditor({ mode: 'create' })}>
              {t('playlists.newSmart')}
            </button>
            <button className="ghost-button" onClick={() => setNameDialog({ mode: 'create-manual', name: '' })}>
              {t('playlists.newManual')}
            </button>
          </div>
        </div>
      ) : (
        <div className="playlist-grid">
          {playlists.map((playlist) => (
            <article key={playlist.id} className="playlist-card">
              <button className="playlist-card-main" onClick={() => app.navigate({ name: 'playlist', playlistId: playlist.id })}>
                <div className="playlist-card-icon">
                  <Icon name={playlist.kind === 'manual' ? 'queue' : 'playlist'} size={20} />
                </div>
                <div className="playlist-card-body">
                  <div className="playlist-card-title">{playlist.name}</div>
                  <div className="playlist-card-count">
                    <span className={`badge ${playlist.kind === 'manual' ? '' : 'badge-accent'}`}>
                      {playlist.kind === 'manual' ? t('playlists.kind.manual') : t('playlists.kind.smart')}
                    </span>{' '}
                    {t('playlists.matches', { n: counts.get(playlist.id) ?? 0 })}
                  </div>
                  {playlist.kind === 'smart' ? (
                    <div className="chip-row">
                      {summaryChips(playlist.rules ?? defaultPlaylistRules(), t, folderName).map((chip) => (
                        <span key={chip} className="chip chip-static">
                          {chip}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </button>
              <div className="playlist-card-actions">
                <button
                  className="ghost-button small"
                  onClick={() =>
                    playlist.kind === 'smart'
                      ? setEditor({ mode: 'edit', playlistId: playlist.id })
                      : setNameDialog({ mode: 'rename', playlistId: playlist.id, name: playlist.name })
                  }
                >
                  {playlist.kind === 'smart' ? t('playlists.edit') : t('playlists.rename')}
                </button>
                <button className="icon-button" onClick={() => setDeleteTarget(playlist)} title={t('playlists.delete')}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <PlaylistRuleEditor
        open={editor !== null}
        title={editor?.mode === 'edit' ? t('playlists.edit') : t('playlists.newSmart')}
        initialName={editingPlaylist?.name ?? ''}
        initialRules={editingPlaylist?.rules ?? defaultPlaylistRules()}
        folders={folders}
        allTags={allTags}
        onSubmit={(name, rules) => void submitSmart(name, rules)}
        onCancel={() => setEditor(null)}
      />

      <ConfirmDialog
        open={nameDialog !== null}
        title={nameDialog?.mode === 'rename' ? t('playlists.rename') : t('playlists.newManual')}
        confirmLabel={t('common.save')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void submitNameDialog()}
        onCancel={() => setNameDialog(null)}
      >
        <input
          className="dialog-input"
          type="text"
          autoFocus
          value={nameDialog?.name ?? ''}
          placeholder={t('playlists.namePlaceholder')}
          onChange={(event) =>
            setNameDialog((current) => (current ? { ...current, name: event.target.value } : current))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submitNameDialog()
          }}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('playlists.delete')}
        message={t('playlists.deleteConfirm', { name: deleteTarget?.name ?? '' })}
        danger
        confirmLabel={t('playlists.delete')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}

export function summaryChips(
  rules: PlaylistRules,
  t: (key: string, params?: Record<string, string | number>) => string,
  folderName: (id: string) => string
): string[] {
  const chips: string[] = []
  if (rules.unplayedOnly) chips.push(t('playlists.unplayedOnly'))
  if (rules.completedOnly) chips.push(t('playlists.completedOnly'))
  if (rules.starredOnly) chips.push(t('playlists.starredOnly'))
  if (rules.minDurationSec !== null || rules.maxDurationSec !== null) {
    const min = rules.minDurationSec !== null ? formatDuration(rules.minDurationSec) : '0:00'
    const max = rules.maxDurationSec !== null ? formatDuration(rules.maxDurationSec) : '∞'
    chips.push(`${min} – ${max}`)
  }
  if (rules.publishedWithinDays !== null) chips.push(`${rules.publishedWithinDays}d`)
  if (rules.limit !== null) chips.push(`≤ ${rules.limit}`)
  for (const folderId of rules.folderIds) chips.push(`📁 ${folderName(folderId)}`)
  for (const tag of rules.tags) chips.push(`#${tag}`)
  return chips
}
