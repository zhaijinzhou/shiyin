import { useCallback } from 'react'
import { api } from '../lib/api'
import { useApp } from '../state/AppProvider'
import { usePlayer } from '../state/PlayerProvider'
import type { Episode } from '@shared/contracts'

/** 单集操作的统一入口：各视图复用，保证行为与提示一致。 */
export function useEpisodeActions(episode: Episode): {
  play: () => void
  toggleStar: () => Promise<void>
  toggleArchive: () => Promise<void>
  markPlayed: (played: boolean) => Promise<void>
  addToQueue: (position: 'next' | 'end') => Promise<void>
  download: () => Promise<void>
  cancelDownload: () => Promise<void>
  removeDownload: () => Promise<void>
  openFolder: () => Promise<void>
  clearProgress: () => Promise<void>
  openLink: () => Promise<void>
} {
  const { runTask } = useApp()
  const player = usePlayer()

  const play = useCallback(() => {
    player.playEpisode(episode.id)
  }, [episode.id, player])

  const toggleStar = useCallback(async () => {
    await runTask(() => api.subscriptions.setStarred({ episodeId: episode.id, starred: !episode.starred }))
  }, [episode.id, episode.starred, runTask])

  const toggleArchive = useCallback(async () => {
    await runTask(() => api.subscriptions.setArchived({ episodeId: episode.id, archived: !episode.archived }))
  }, [episode.id, episode.archived, runTask])

  const markPlayed = useCallback(
    async (played: boolean) => {
      await runTask(() => api.subscriptions.markPlayed({ episodeId: episode.id, played }))
    },
    [episode.id, runTask]
  )

  const addToQueue = useCallback(
    async (position: 'next' | 'end') => {
      await runTask(() => api.queue.add({ episodeIds: [episode.id], position }))
    },
    [episode.id, runTask]
  )

  const download = useCallback(async () => {
    await runTask(() => api.download.start({ episodeIds: [episode.id] }))
  }, [episode.id, runTask])

  const cancelDownload = useCallback(async () => {
    await runTask(() => api.download.cancel({ episodeId: episode.id }))
  }, [episode.id, runTask])

  const removeDownload = useCallback(async () => {
    await runTask(() => api.download.remove({ episodeId: episode.id }))
  }, [episode.id, runTask])

  const openFolder = useCallback(async () => {
    await runTask(() => api.download.openFolder({ episodeId: episode.id }), { silentError: true })
  }, [episode.id, runTask])

  const clearProgress = useCallback(async () => {
    await runTask(() => api.progress.clear({ episodeId: episode.id }))
  }, [episode.id, runTask])

  const openLink = useCallback(async () => {
    const target = episode.link || episode.audioUrl
    if (target) await runTask(() => api.app.openExternal(target), { silentError: true })
  }, [episode.audioUrl, episode.link, runTask])

  return {
    play,
    toggleStar,
    toggleArchive,
    markPlayed,
    addToQueue,
    download,
    cancelDownload,
    removeDownload,
    openFolder,
    clearProgress,
    openLink
  }
}
