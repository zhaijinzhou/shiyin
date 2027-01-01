import { app, clipboard } from 'electron'
import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, type LibrarySnapshot, type PlaylistRules } from '@shared/contracts'
import { AppError } from '../lib/errors'
import { buildM3u, buildShareText } from '../lib/m3u'
import {
  dateStamp,
  pickPodcastPatch,
  resolvePlaylistEpisodes,
  saveAs,
  type IpcRegistrar
} from './helpers'

/** 注册目录、订阅、分组、标签、播放列表、单集状态、进度、队列与历史相关 IPC。 */
export function registerLibraryIpc({ context, handle, afterWrite }: IpcRegistrar): void {
  const { store } = context

  /* ---------------- 快照 ---------------- */
  handle<undefined, LibrarySnapshot>(IPC.getSnapshot, () => context.getSnapshot())

  /* ---------------- 目录搜索 ---------------- */
  handle(IPC.catalogSearch, async (query: { term: string; country?: 'cn' | 'us' | 'auto'; limit?: number }) => {
    return context.catalog.search({
      term: String(query?.term ?? ''),
      country: query?.country,
      limit: query?.limit
    })
  })
  handle(IPC.catalogBrowse, async (query: { genreId: string; country?: 'cn' | 'us' | 'auto'; limit?: number }) => {
    return context.catalog.browse({
      genreId: String(query?.genreId ?? ''),
      country: query?.country,
      limit: query?.limit
    })
  })
  handle(IPC.catalogLookup, async (input: { itunesId: string }) => context.catalog.lookup(String(input?.itunesId ?? '')))
  handle(IPC.catalogGenreCounts, async (input: { country: 'cn' | 'us' | 'auto' }) =>
    context.catalog.genreCounts({ country: input?.country ?? 'auto' })
  )
  handle(IPC.catalogSearchPeople, async (input: { term: string; country?: 'cn' | 'us' | 'auto'; limit?: number }) =>
    context.catalog.searchPeople({
      term: input?.term ?? '',
      country: input?.country ?? 'auto',
      limit: input?.limit
    })
  )

  /* ---------------- feed ---------------- */
  handle(IPC.feedPreview, async (input: { feedUrl: string }) => context.feeds.preview(String(input?.feedUrl ?? '')))
  handle(IPC.feedDiscover, async (input: { input: string }) => context.feeds.discover(String(input?.input ?? '')))
  handle(IPC.feedSubscribe, async (input: { feedUrl?: string; itunesId?: string }) => {
    const result = await context.feeds.subscribe({ feedUrl: input?.feedUrl, itunesId: input?.itunesId })
    afterWrite()
    return result
  })
  handle(IPC.feedRefresh, async (input?: { podcastId?: string }) => {
    const result = await context.feeds.refresh(input?.podcastId)
    afterWrite()
    return result
  })

  /* ---------------- 订阅管理 ---------------- */
  handle(IPC.unsubscribe, async (input: { podcastId: string; keepFiles: boolean }) => {
    const podcast = store.getPodcast(String(input?.podcastId ?? ''))
    if (!podcast) return
    const keepFiles = Boolean(input?.keepFiles)
    // 保留带收藏/进度/归档/下载状态的单集记录（REQ-02-009 AC-2），其余删除
    const { filePaths } = store.removePodcast(podcast.id, { clearDownloads: !keepFiles })
    if (!keepFiles) {
      for (const filePath of filePaths) {
        try {
          if (existsSync(filePath)) unlinkSync(filePath)
        } catch (error) {
          console.error('[ipc] 删除下载文件失败', filePath, error)
        }
      }
    }
    store.flushNow()
    afterWrite()
  })
  handle(IPC.reorder, async (input: { podcastIds: string[] }) => {
    store.reorderPodcasts(Array.isArray(input?.podcastIds) ? input.podcastIds.map(String) : [])
    store.flushNow()
    afterWrite()
  })
  handle(IPC.reorderInFolder, async (input: { folderId: string | null; podcastIds: string[] }) => {
    store.reorderPodcastsInFolder(
      input?.folderId ?? null,
      Array.isArray(input?.podcastIds) ? input.podcastIds.map(String) : []
    )
    store.flushNow()
    afterWrite()
  })
  handle(IPC.setSort, async (input: { mode: 'manual' | 'recent' | 'unplayed' }) => {
    const mode = input?.mode
    if (mode !== 'manual' && mode !== 'recent' && mode !== 'unplayed') return
    store.updateSettings({ librarySort: mode })
    store.flushNow()
    afterWrite()
  })
  handle(IPC.podcastUpdate, async (input: { podcastId: string; patch: Record<string, unknown> }) => {
    const podcastId = String(input?.podcastId ?? '')
    const allowed = pickPodcastPatch(input?.patch ?? {})
    store.updatePodcast(podcastId, allowed)
    store.flushNow()
    afterWrite()
  })

  /* ---------------- 分组 / 标签（REQ-02-002 / 02-003） ---------------- */
  handle(IPC.folderCreate, async (input: { name: string; parentId: string | null }) => {
    try {
      const folder = store.addFolder({ name: String(input?.name ?? ''), parentId: input?.parentId ?? null })
      store.flushNow()
      afterWrite()
      return folder
    } catch (error) {
      throw new AppError('validation', error instanceof Error ? error.message : String(error))
    }
  })
  handle(IPC.folderRename, async (input: { folderId: string; name: string }) => {
    store.renameFolder(String(input?.folderId ?? ''), String(input?.name ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.folderRemove, async (input: { folderId: string }) => {
    store.removeFolder(String(input?.folderId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.folderToggle, async (input: { folderId: string; collapsed: boolean }) => {
    store.setFolderCollapsed(String(input?.folderId ?? ''), Boolean(input?.collapsed))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.folderMove, async (input: { folderId: string; parentId: string | null; toIndex?: number }) => {
    store.moveFolder(String(input?.folderId ?? ''), input?.parentId ?? null, input?.toIndex)
    store.flushNow()
    afterWrite()
  })
  handle(IPC.folderAssign, async (input: { podcastId: string; folderId: string | null }) => {
    store.assignPodcastFolder(String(input?.podcastId ?? ''), input?.folderId ?? null)
    store.flushNow()
    afterWrite()
  })
  handle(IPC.tagsSet, async (input: { podcastId: string; tags: string[] }) => {
    store.setPodcastTags(String(input?.podcastId ?? ''), Array.isArray(input?.tags) ? input.tags.map(String) : [])
    store.flushNow()
    afterWrite()
  })

  /* ---------------- 播放列表（REQ-02-010 / 02-011） ---------------- */
  handle(
    IPC.playlistCreate,
    async (input: {
      name: string
      kind?: 'smart' | 'manual'
      rules?: PlaylistRules
      episodeIds?: string[]
    }) => {
      try {
        const playlist = store.createPlaylist({
          name: String(input?.name ?? ''),
          kind: input?.kind,
          rules: input?.rules,
          episodeIds: Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : []
        })
        store.flushNow()
        afterWrite()
        return playlist
      } catch (error) {
        throw new AppError('validation', error instanceof Error ? error.message : String(error))
      }
    }
  )
  handle(
    IPC.playlistUpdate,
    async (input: { playlistId: string; name?: string; rules?: PlaylistRules; episodeIds?: string[] }) => {
      store.updatePlaylist(String(input?.playlistId ?? ''), {
        name: input?.name,
        rules: input?.rules,
        episodeIds: input?.episodeIds
      })
      store.flushNow()
      afterWrite()
    }
  )
  handle(IPC.playlistRemove, async (input: { playlistId: string }) => {
    store.removePlaylist(String(input?.playlistId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.playlistAddEpisodes, async (input: { playlistId: string; episodeIds: string[] }) => {
    const added = store.addEpisodesToPlaylist(
      String(input?.playlistId ?? ''),
      Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : []
    )
    if (added > 0) {
      store.flushNow()
      afterWrite()
    }
    return added
  })
  handle(IPC.playlistRemoveEpisode, async (input: { playlistId: string; episodeId: string }) => {
    store.removeEpisodeFromPlaylist(String(input?.playlistId ?? ''), String(input?.episodeId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.playlistReorder, async (input: { playlistId: string; episodeIds: string[] }) => {
    store.reorderPlaylistEpisodes(
      String(input?.playlistId ?? ''),
      Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : []
    )
    store.flushNow()
    afterWrite()
  })
  handle(IPC.playlistExportM3u, async (input: { playlistId: string }) => {
    const playlist = store.getPlaylist(String(input?.playlistId ?? ''))
    if (!playlist) return { canceled: true, count: 0 }
    const episodes = resolvePlaylistEpisodes(store, playlist)
    const target = await saveAs(context.getWindow(), {
      title: '导出播放列表',
      defaultPath: join(app.getPath('documents'), `${playlist.name}-${dateStamp()}.m3u`),
      filters: [{ name: 'M3U', extensions: ['m3u', 'm3u8'] }]
    })
    if (!target) return { canceled: true, count: 0 }
    writeFileSync(target, buildM3u({ episodes, podcasts: store.getPodcasts() }), 'utf8')
    return { canceled: false, path: target, count: episodes.length }
  })
  handle(IPC.playlistCopyText, async (input: { playlistId: string }) => {
    const playlist = store.getPlaylist(String(input?.playlistId ?? ''))
    if (!playlist) return 0
    const episodes = resolvePlaylistEpisodes(store, playlist)
    clipboard.writeText(buildShareText({ episodes, podcasts: store.getPodcasts(), title: playlist.name }))
    return episodes.length
  })

  /* ---------------- 单集状态与进度 ---------------- */
  handle(IPC.setStarred, async (input: { episodeId: string; starred: boolean }) => {
    store.setStarred(String(input?.episodeId ?? ''), Boolean(input?.starred))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.archivePlayed, async (input: { podcastId?: string }) => {
    const result = store.archivePlayedEpisodes(input?.podcastId ? String(input.podcastId) : undefined)
    if (result.archived > 0) store.flushNow()
    return result
  })
  handle(IPC.setArchived, async (input: { episodeId: string; archived: boolean }) => {
    store.setArchived(String(input?.episodeId ?? ''), Boolean(input?.archived))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.markPlayed, async (input: { episodeId: string; played: boolean }) => {
    store.markPlayed(String(input?.episodeId ?? ''), Boolean(input?.played))
    store.flushNow()
    afterWrite()
  })
  handle(
    IPC.progressSave,
    async (input: { episodeId: string; positionSec: number; durationSec: number; listenedSec?: number }) => {
      const episode = store.saveProgress({
        episodeId: String(input?.episodeId ?? ''),
        positionSec: Number(input?.positionSec ?? 0),
        durationSec: Number(input?.durationSec ?? 0),
        listenedSec: Number(input?.listenedSec ?? 0)
      })
      // 听完自动删除已下载文件（REQ-05-006，可选）
      if (episode && episode.progress?.completed && store.getSettings().autoDeletePlayed) {
        const current = store.getEpisode(episode.id)
        if (current?.download.state === 'done') context.downloads.remove(episode.id)
      }
      // 进度写盘防抖即可，不广播快照（避免每 5 秒全量刷新界面）；退出前会 flushNow
    }
  )
  handle(IPC.progressClear, async (input: { episodeId: string }) => {
    store.clearProgress(String(input?.episodeId ?? ''))
    store.flushNow()
    afterWrite()
  })

  /* ---------------- 队列 ---------------- */
  handle(IPC.queueSet, async (input: { episodeIds: string[] }) => {
    store.setQueue(Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : [])
    store.flushNow()
    afterWrite()
  })
  handle(IPC.queueAdd, async (input: { episodeIds: string[]; position?: 'next' | 'end' }) => {
    store.addToQueue(
      Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : [],
      input?.position === 'next' ? 'next' : 'end'
    )
    store.flushNow()
    afterWrite()
  })
  handle(IPC.queueRemove, async (input: { episodeId: string }) => {
    store.removeFromQueue(String(input?.episodeId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.queueMove, async (input: { episodeId: string; toIndex: number }) => {
    store.moveInQueue(String(input?.episodeId ?? ''), Number(input?.toIndex ?? 0))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.queueClear, async () => {
    store.clearQueue()
    store.flushNow()
    afterWrite()
  })

  /* ---------------- 历史 ---------------- */
  handle(IPC.historyClear, async () => {
    store.clearHistory()
    store.flushNow()
    afterWrite()
  })
  handle(IPC.historyRemove, async (input: { entryId: string }) => {
    store.removeHistoryEntry(String(input?.entryId ?? ''))
    store.flushNow()
    afterWrite()
  })
}
