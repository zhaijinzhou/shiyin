import { useMemo, useState } from 'react'
import { defaultPlaylistRules, type PlaylistRules } from '@shared/contracts'
import { evaluateSmartPlaylist } from '@shared/playlist'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import { useI18n } from '../hooks/useI18n'
import { api } from '../lib/api'
import { EpisodeRow } from '../components/EpisodeRow'
import { PlaylistRuleEditor } from '../components/PlaylistRuleEditor'
import { Icon } from '../components/Icons'
import { summaryChips } from './PlaylistsView'

/** 播放列表详情（REQ-02-010）：实时求值规则并展示匹配单集。 */
export function PlaylistView({ playlistId }: { playlistId: string }): JSX.Element {
  const app = useApp()
  const player = usePlayer()
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const snapshot = app.snapshot
  const playlist = snapshot?.playlists.find((item) =>
    playlistId === 'first' ? item === [...(snapshot?.playlists ?? [])].sort((a, b) => a.sortIndex - b.sortIndex)[0] : item.id === playlistId
  )
  const folders = snapshot?.folders ?? []
  const podcasts = snapshot?.podcasts ?? []
  const episodes = snapshot?.episodes ?? []
  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const podcast of podcasts) for (const tag of podcast.tags) set.add(tag)
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [podcasts])

  const matches = useMemo(
    () => (playlist ? evaluateSmartPlaylist(playlist.rules, { episodes, podcasts, folders }) : []),
    [playlist, episodes, podcasts, folders]
  )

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

  const playAll = async (): Promise<void> => {
    if (matches.length === 0) return
    const ids = matches.map((episode) => episode.id)
    await app.runTask(() => api.queue.add({ episodeIds: ids, position: 'end' }), {
      successToast: t('playlists.addedToQueue', { n: ids.length })
    })
    player.playEpisode(ids[0])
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
          <p className="view-subtitle">{t('playlists.matches', { n: matches.length })}</p>
          <div className="chip-row playlist-chip-row">
            {summaryChips(playlist.rules, t, folderName).map((chip) => (
              <span key={chip} className="chip chip-static">
                {chip}
              </span>
            ))}
          </div>
        </div>
        <div className="header-actions">
          <button className="primary-button" disabled={matches.length === 0} onClick={() => void playAll()}>
            <Icon name="play" size={15} />
            {t('playlists.playAll')}
          </button>
          <button className="ghost-button" onClick={() => setEditing(true)}>
            <Icon name="settings" size={15} />
            {t('playlists.edit')}
          </button>
        </div>
      </header>

      {matches.length === 0 ? (
        <div className="empty-state">
          <Icon name="playlist" size={36} />
          <p>{t('playlists.noMatches')}</p>
          <button className="ghost-button" onClick={() => setEditing(true)}>
            {t('playlists.edit')}
          </button>
        </div>
      ) : (
        <div className="episode-list">
          {matches.map((episode) => (
            <EpisodeRow
              key={episode.id}
              episode={episode}
              podcast={podcasts.find((podcast) => podcast.id === episode.podcastId)}
              showPodcast
              onOpenPodcast={() => app.navigate({ name: 'podcast', podcastId: episode.podcastId })}
            />
          ))}
        </div>
      )}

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
    </div>
  )
}
