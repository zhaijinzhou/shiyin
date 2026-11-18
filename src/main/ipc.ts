import { app, BrowserWindow, clipboard, dialog, ipcMain, net, session, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import {
  APP_NAME,
  IPC,
  type AppEvent,
  type Episode,
  type LibrarySnapshot,
  type PlayerBroadcast,
  type PlayerCommand,
  type PlaylistRules,
  type Podcast,
  type Settings,
  type TraceCategory
} from '@shared/contracts'
import { normalizeXimalayaAudioUrl } from '@shared/media'
import { mediaHeaderProfiles } from './lib/media-headers'
import { localizeError } from './lib/errors'
import { AppError } from './lib/errors'
import { buildM3u, buildShareText } from './lib/m3u'
import { formatAllNotesMarkdown, formatEpisodeNotesMarkdown, obsidianFileName } from '@shared/notes'
import { buildProgressExport } from '@shared/progress-export'
import { buildStorageReport, deleteStorageFiles, resolveStoredPath } from './download/storage'
import { classifyBackupFile } from '@shared/backup'
import { buildDiagnostics, buildDiagnosticsSummary } from '@shared/diagnostics'
import { BUILD_INFO } from '@shared/build-info'
import { mainLogs } from './logging'
import { release as osRelease } from 'node:os'
import { parseMigrationFile } from './feed/migration'
import type { NoteSyncService } from './notes/sync'
import type { SearchService } from './search-service'
import type { ChapterService } from './chapter-service'
import type { AsrManager } from './transcribe/manager'
import type { AsrModelDownloader } from './transcribe/model-download'
import { buildShareCardSvg } from '@shared/share-card'
import { isAllowedLocalFile } from './lib/paths'
import type { DownloadManager } from './download/downloader'
import type { ItunesCatalog } from './catalog/itunes'
import type { FeedService } from './feed/service'
import type { MiniPlayerWindow } from './mini-window'
import { AUDIO_EXTENSIONS, type LocalImportService } from './local-import'
import type { TranscriptService } from './transcript-service'
import type { DownloadManifest } from './download/manifest'
import type { TraceService } from './traces'
import type { CoverCache } from './cover-cache'
import type { LibraryStore } from './store/library-store'
import { sanitizeSettingsPatch, defaultSettings } from './store/defaults'

/**
 * IPC 注册（ADR-004）。
 *
 * 约定：
 * - 所有 handler 统一经过 `handle()` 包装：业务异常 → 已本地化 Error；
 * - 渲染进程只能通过这些 handler 触达文件系统与网络；
 * - 每次写操作后广播快照，渲染层始终以快照为唯一事实来源。
 */

export interface IpcContext {
  store: LibraryStore
  catalog: ItunesCatalog
  feeds: FeedService
  downloads: DownloadManager
  getSnapshot(): LibrarySnapshot
  broadcastSnapshot(): void
  emit(event: AppEvent): void
  getWindow(): BrowserWindow | null
  /** 关闭主窗口（统一处理关闭到托盘/退出）。 */
  closeWindow?: () => void
  appVersion: string
  /** 设置变更后的副作用（如重新注册全局快捷键）。 */
  onSettingsChanged?: (settings: Settings) => void
  /** 迷你播放器窗口（REQ-03-015）。 */
  miniWindow?: MiniPlayerWindow | null
  /** 字幕 / 逐字稿服务（REQ-06-004 / 06-006）。 */
  transcripts: TranscriptService
  /** 本地音频导入服务（REQ-05-010）。 */
  localImport: LocalImportService
  /** 下载清单（供清理类功能使用）。 */
  getManifest: () => DownloadManifest
  /** 痕迹清理服务（REQ-12-004），延迟创建。 */
  traces: () => TraceService
  /** 封面缓存（REQ-05-011）。 */
  covers: CoverCache
  /** 第三方笔记同步（REQ-07-005，接口预留）。 */
  noteSync: NoteSyncService
  /** 本地转写（实验批）。 */
  asr: { manager: AsrManager; downloader: AsrModelDownloader }
  /** 全文搜索（REQ-06-005）。 */
  search: SearchService
  /** 自动章节（REQ-06-008）。 */
  chapters: ChapterService
}

type Handler<TInput, TOutput> = (input: TInput) => Promise<TOutput> | TOutput

export function registerIpcHandlers(context: IpcContext): void {
  const { store } = context

  const handle = <TInput, TOutput>(channel: string, handler: Handler<TInput, TOutput>): void => {
    ipcMain.handle(channel, async (_event, input: TInput) => {
      try {
        return await handler(input)
      } catch (error) {
        const locale = store.getSettings().locale
        console.error(`[ipc] ${channel} failed`, error)
        throw localizeError(error, locale)
      }
    })
  }

  const afterWrite = (): LibrarySnapshot => {
    const snapshot = context.getSnapshot()
    context.broadcastSnapshot()
    return snapshot
  }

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
    return context.catalog.browse({ genreId: String(query?.genreId ?? ''), country: query?.country, limit: query?.limit })
  })
  handle(IPC.catalogLookup, async (input: { itunesId: string }) => context.catalog.lookup(String(input?.itunesId ?? '')))
  handle(IPC.catalogGenreCounts, async (input: { country: 'cn' | 'us' | 'auto' }) =>
    context.catalog.genreCounts({ country: input?.country ?? 'auto' })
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
  handle(IPC.playlistCreate, async (input: {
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
  })
  handle(IPC.playlistUpdate, async (input: { playlistId: string; name?: string; rules?: PlaylistRules; episodeIds?: string[] }) => {
    store.updatePlaylist(String(input?.playlistId ?? ''), {
      name: input?.name,
      rules: input?.rules,
      episodeIds: input?.episodeIds
    })
    store.flushNow()
    afterWrite()
  })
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

  /* ---------------- 时间戳笔记（REQ-07-001 / 07-004） ---------------- */
  handle(
    IPC.notesCreate,
    async (input: {
      episodeId: string
      positionSec: number
      text: string
      tags?: string[]
      quoteText?: string
      quoteStartSec?: number
      quoteEndSec?: number
    }) => {
    try {
      const note = store.createNote({
        episodeId: String(input?.episodeId ?? ''),
        positionSec: Number(input?.positionSec ?? 0),
        text: String(input?.text ?? ''),
        tags: Array.isArray(input?.tags) ? input.tags.map(String) : [],
        quoteText: input?.quoteText ? String(input.quoteText) : undefined,
        quoteStartSec: typeof input?.quoteStartSec === 'number' ? input.quoteStartSec : undefined,
        quoteEndSec: typeof input?.quoteEndSec === 'number' ? input.quoteEndSec : undefined
      })
      store.flushNow()
      afterWrite()
      return note
    } catch (error) {
      throw new AppError('validation', error instanceof Error ? error.message : String(error))
    }
  }
  )
  handle(IPC.notesUpdate, async (input: { noteId: string; text?: string; tags?: string[]; positionSec?: number }) => {
    store.updateNote(String(input?.noteId ?? ''), {
      text: input?.text,
      tags: Array.isArray(input?.tags) ? input.tags.map(String) : undefined,
      positionSec: typeof input?.positionSec === 'number' ? input.positionSec : undefined
    })
    store.flushNow()
    afterWrite()
  })
  handle(IPC.notesRemove, async (input: { noteId: string }) => {
    store.removeNote(String(input?.noteId ?? ''))
    store.flushNow()
    afterWrite()
  })
  handle(IPC.notesExportMarkdown, async (input: { episodeId?: string }) => {
    const episodeId = input?.episodeId ? String(input.episodeId) : undefined
    const notes = episodeId ? store.getNotesForEpisode(episodeId) : store.getNotes()
    if (notes.length === 0) return { canceled: true, count: 0 }
    const exportedAt = new Date().toISOString()
    const episode = episodeId ? store.getEpisode(episodeId) : undefined
    const content = episode
      ? formatEpisodeNotesMarkdown({
          podcast: store.getPodcast(episode.podcastId),
          episode,
          notes,
          exportedAt
        })
      : formatAllNotesMarkdown({
          podcasts: store.getPodcasts(),
          episodes: store.raw().episodes,
          notes,
          exportedAt
        })
    const target = await saveAs(context.getWindow(), {
      title: '导出笔记',
      defaultPath: join(app.getPath('documents'), `拾音笔记-${dateStamp()}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (!target) return { canceled: true, count: 0 }
    // 原子写：先写 .tmp 再 rename，避免半截文件（REQ-07-004 AC）
    writeFileSync(`${target}.tmp`, content, 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target, count: notes.length }
  })

  handle(IPC.notesExportObsidian, async (input?: { episodeId?: string }) => {
    const episodeId = input?.episodeId ? String(input.episodeId) : undefined
    const notes = episodeId ? store.getNotesForEpisode(episodeId) : store.getNotes()
    if (notes.length === 0) return { canceled: true, count: 0, failed: 0 }
    const window = context.getWindow()
    const picked = window
      ? await dialog.showOpenDialog(window, {
          title: '选择 Obsidian 库文件夹',
          properties: ['openDirectory', 'createDirectory']
        })
      : { canceled: true, filePaths: [] }
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true, count: 0, failed: 0 }
    const folder = picked.filePaths[0]
    const exportedAt = new Date().toISOString()
    const groups = new Map<string, typeof notes>()
    for (const note of notes) {
      const group = groups.get(note.episodeId) ?? []
      group.push(note)
      groups.set(note.episodeId, group)
    }
    const used = new Set<string>()
    let count = 0
    let failed = 0
    for (const [id, groupNotes] of groups) {
      const episode = store.getEpisode(id)
      if (!episode) continue
      const fileName = obsidianFileName(episode, store.getPodcast(episode.podcastId), exportedAt, used)
      const target = join(folder, fileName)
      const content = formatEpisodeNotesMarkdown({
        podcast: store.getPodcast(episode.podcastId),
        episode,
        notes: groupNotes,
        exportedAt
      })
      try {
        writeFileSync(`${target}.tmp`, content, 'utf8')
        renameSync(`${target}.tmp`, target)
        count += 1
      } catch (error) {
        failed += 1
        console.error('[notes] obsidian export failed', target, error)
      }
    }
    return { canceled: false, path: folder, count, failed }
  })

  handle(IPC.notesExportCard, async (input: { noteId: string; theme?: 'dark' | 'light' }) => {
    const note = store.getNote(String(input?.noteId ?? ''))
    if (!note) throw new AppError('validation', '笔记不存在')
    const episode = store.getEpisode(note.episodeId)
    if (!episode) throw new AppError('validation', '来源单集已不存在，无法生成分享卡片')
    const svg = buildShareCardSvg({
      note,
      episode,
      podcast: store.getPodcast(episode.podcastId),
      theme: input?.theme === 'light' ? 'light' : 'dark',
      accent: store.getSettings().accent,
      exportedAt: new Date().toISOString()
    })
    const target = await saveAs(context.getWindow(), {
      title: '保存分享卡片',
      defaultPath: join(app.getPath('documents'), `拾音卡片-${dateStamp()}.svg`),
      filters: [{ name: 'SVG 图片', extensions: ['svg'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(`${target}.tmp`, svg, 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target }
  })

  /* ---------------- 按嘉宾/人名搜索（REQ-01-006） ---------------- */
  handle(IPC.catalogSearchPeople, async (input: { term: string; country?: 'cn' | 'us' | 'auto'; limit?: number }) =>
    context.catalog.searchPeople({
      term: input?.term ?? '',
      country: input?.country ?? 'auto',
      limit: input?.limit
    })
  )

  /* ---------------- 自动章节（REQ-06-008） ---------------- */
  handle(IPC.chaptersGet, async (input: { episodeId: string }) => ({ chapters: context.chapters.get(input.episodeId) }))
  handle(IPC.chaptersGenerate, async (input: { episodeId: string }) => context.chapters.generate(input))

  /* ---------------- 音频片段导出（REQ-07-003） ---------------- */
  handle(IPC.clipSave, async (input: { data: Uint8Array; suggestedName?: string }) => {
    const data = input?.data
    if (!(data instanceof Uint8Array) || data.length === 0) throw new AppError('validation', '音频片段为空')
    if (data.length > 200 * 1024 * 1024) throw new AppError('validation', '音频片段过大（>200MB）')
    const safeName = (input.suggestedName ?? '音频片段.wav').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
    const target = await saveAs(context.getWindow(), {
      title: '保存音频片段',
      defaultPath: join(app.getPath('music'), safeName.endsWith('.wav') ? safeName : `${safeName}.wav`),
      filters: [{ name: 'WAV 音频', extensions: ['wav'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(target, Buffer.from(data))
    return { canceled: false, path: target }
  })

  /* ---------------- 全文搜索（REQ-06-005） ---------------- */
  handle(IPC.searchQuery, async (input: { query: string; limitPerKind?: number }) =>
    context.search.query({ query: input?.query ?? '', limitPerKind: input?.limitPerKind })
  )

  /* ---------------- 本地转写（REQ-06-001/06-002，实验批） ---------------- */
  handle(IPC.asrStatus, async () => context.asr.manager.status())
  handle(IPC.asrStart, async (input: { episodeId: string }) => context.asr.manager.start(input))
  handle(IPC.asrPush, async (input: { sessionId: string; samples: Float32Array }) =>
    context.asr.manager.push({ sessionId: input.sessionId, samples: input.samples })
  )
  handle(IPC.asrFinish, async (input: { sessionId: string }) => context.asr.manager.finish(input))
  handle(IPC.asrCancel, async (input: { sessionId: string }) => context.asr.manager.cancel(input))
  handle(IPC.asrModelStatus, async () => context.asr.downloader.status())
  handle(IPC.asrModelDownload, async () => context.asr.downloader.download())
  handle(IPC.asrModelCancel, async () => context.asr.downloader.cancel())

  /* ---------------- 第三方笔记同步（REQ-07-005，接口预留） ---------------- */
  handle(IPC.noteSyncProviders, async () => context.noteSync.listProviders())
  handle(IPC.noteSyncExport, async (input: { providerId: string }) =>
    context.noteSync.exportNotes({
      notes: store.raw().notes,
      episodes: store.raw().episodes,
      podcasts: store.raw().podcasts,
      providerId: input?.providerId as never
    })
  )

  /* ---------------- 封面缓存（REQ-05-011） ---------------- */
  handle(IPC.coversResolve, async (input: { url: string }) => context.covers.resolve(String(input?.url ?? '')))

  /* ---------------- 痕迹清理（REQ-12-004） ---------------- */
  handle(IPC.tracesScan, async () => context.traces().scan())
  handle(IPC.tracesClear, async (input: { categories: string[] }) => {
    const allowed: TraceCategory[] = ['history', 'cache', 'covers', 'tempFiles', 'transcripts', 'orphanEpisodes']
    const categories = Array.isArray(input?.categories)
      ? input.categories.filter((item): item is TraceCategory => (allowed as string[]).includes(String(item)))
      : []
    const result = await context.traces().clear(categories)
    store.flushNow()
    afterWrite()
    return result
  })

  /* ---------------- 本地音频导入（REQ-05-010） ---------------- */
  handle(IPC.localImportPick, async () => {
    const dialogWindow = context.getWindow()
    const result = await (dialogWindow
      ? dialog.showOpenDialog(dialogWindow, {
          title: '导入本地音频',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }]
        })
      : dialog.showOpenDialog({
          title: '导入本地音频',
          properties: ['openFile', 'multiSelections'],
          filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }]
        }))
    if (result.canceled || result.filePaths.length === 0) return []
    return context.localImport.describe(result.filePaths)
  })
  handle(IPC.localImportCommit, async (input: { entries: Array<{ path: string; title: string; coverUrl: string }> }) => {
    const result = context.localImport.importFiles(Array.isArray(input?.entries) ? input.entries : [])
    store.flushNow()
    afterWrite()
    return result
  })

  /* ---------------- 字幕 / 逐字稿（REQ-06-004 / 06-006） ---------------- */
  handle(IPC.transcriptLoad, async (input: { episodeId: string }) =>
    context.transcripts.load(String(input?.episodeId ?? ''))
  )
  handle(IPC.transcriptImport, async (input: { episodeId: string }) => {
    const episodeId = String(input?.episodeId ?? '')
    const source = await chooseFile(context.getWindow(), {
      title: '导入字幕文件',
      properties: ['openFile'],
      filters: [{ name: '字幕', extensions: ['vtt', 'srt', 'json'] }]
    })
    if (!source) return { canceled: true, count: 0 }
    const count = context.transcripts.importFromFile(episodeId, source)
    return { canceled: false, count }
  })
  handle(IPC.transcriptExport, async (input: { episodeId: string; format: 'vtt' | 'srt' | 'json' }) => {
    const episodeId = String(input?.episodeId ?? '')
    const format = input?.format === 'vtt' || input?.format === 'json' ? input.format : 'srt'
    const rendered = await context.transcripts.renderExport(episodeId, format)
    const episode = store.getEpisode(episodeId)
    const target = await saveAs(context.getWindow(), {
      title: '导出字幕',
      defaultPath: join(app.getPath('documents'), `${(episode?.title ?? 'transcript').slice(0, 40)}.${format}`),
      filters: [{ name: format.toUpperCase(), extensions: [format] }]
    })
    if (!target) return { canceled: true, count: 0 }
    writeFileSync(target, rendered.content, 'utf8')
    return { canceled: false, path: target, count: rendered.count }
  })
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

  /* ---------------- 进度 ---------------- */
  handle(IPC.progressSave, async (input: { episodeId: string; positionSec: number; durationSec: number; listenedSec?: number }) => {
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
  })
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

  /* ---------------- 下载 ---------------- */
  handle(IPC.downloadStart, async (input: { episodeIds: string[] }) => {
    context.downloads.enqueue(Array.isArray(input?.episodeIds) ? input.episodeIds.map(String) : [])
    afterWrite()
  })
  handle(IPC.downloadCancel, async (input: { episodeId: string }) => {
    context.downloads.cancel(String(input?.episodeId ?? ''))
    afterWrite()
  })
  handle(IPC.downloadPause, async () => {
    context.downloads.pauseAll()
    context.broadcastSnapshot()
  })
  handle(IPC.downloadResume, async () => {
    context.downloads.resumeAll()
    context.broadcastSnapshot()
  })
  handle(IPC.downloadStatus, async () => context.downloads.status())
  handle(IPC.downloadStorageReport, async () => {
    const downloadDir = store.getSettings().downloadDir
    let dirAccessible = true
    let dirFiles: Array<{ name: string; size: number }> = []
    try {
      dirFiles = readdirSync(downloadDir)
        .map((name) => {
          try {
            const stat = statSync(join(downloadDir, name))
            return stat.isFile() ? { name, size: stat.size } : null
          } catch {
            return null
          }
        })
        .filter((entry): entry is { name: string; size: number } => entry !== null)
    } catch {
      dirAccessible = false
    }
    const stats = new Map<string, { exists: boolean; size: number }>()
    for (const episode of store.raw().episodes) {
      if (episode.download.state !== 'done') continue
      const filePath = resolveStoredPath(episode.download.filePath ?? '', downloadDir)
      if (!filePath || stats.has(filePath)) continue
      try {
        const stat = statSync(filePath)
        stats.set(filePath, { exists: stat.isFile(), size: stat.size })
      } catch {
        stats.set(filePath, { exists: false, size: 0 })
      }
    }
    return buildStorageReport({
      episodes: store.raw().episodes,
      podcasts: store.getPodcasts(),
      downloadDir,
      dirAccessible,
      stats,
      dirFiles
    })
  })

  handle(IPC.downloadDeleteFiles, async (input: { episodeIds: string[] }) => {
    const downloadDir = store.getSettings().downloadDir
    const ids = new Set((input?.episodeIds ?? []).map((id) => String(id)))
    const result = deleteStorageFiles({
      episodes: store.raw().episodes.filter((episode) => ids.has(episode.id)),
      downloadDir,
      unlink: (path) => unlinkSync(path),
      clearRecord: (episodeId) => store.setDownload(episodeId, { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null })
    })
    // 同时清理残留的 .part（否则重新下载会带 Range，可能触发 HTTP 416）
    for (const episode of store.raw().episodes) {
      if (!ids.has(episode.id) || !episode.download.filePath) continue
      const partPath = `${episode.download.filePath}.part`
      if (existsSync(partPath)) {
        try {
          unlinkSync(partPath)
        } catch {
          /* ignore */
        }
      }
    }
    if (result.deleted.length > 0 || result.missing.length > 0) {
      store.flushNow()
      afterWrite()
    }
    return result
  })

  handle(IPC.downloadDeleteOrphans, async (input: { fileNames: string[] }) => {
    const downloadDir = store.getSettings().downloadDir
    const referenced = new Set(
      store
        .raw().episodes
        .filter((episode) => episode.download.state === 'done' && episode.download.filePath)
        .map((episode) => basename(episode.download.filePath as string).toLowerCase())
    )
    const deleted: string[] = []
    const failed: Array<{ fileName: string; error: string }> = []
    for (const rawName of input?.fileNames ?? []) {
      const fileName = basename(String(rawName)) === String(rawName) ? String(rawName) : ''
      if (!fileName) {
        failed.push({ fileName: String(rawName), error: '非法文件名' })
        continue
      }
      if (referenced.has(fileName.toLowerCase())) {
        failed.push({ fileName, error: '文件仍被下载记录引用' })
        continue
      }
      try {
        unlinkSync(join(downloadDir, fileName))
        deleted.push(fileName)
      } catch (error) {
        failed.push({ fileName, error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (deleted.length > 0) afterWrite()
    return { deleted, failed }
  })

  handle(IPC.downloadRemove, async (input: { episodeId: string }) => {
    context.downloads.remove(String(input?.episodeId ?? ''))
    afterWrite()
  })
  handle(IPC.downloadReveal, async (input: { episodeId: string }) => {
    const episode = store.getEpisode(String(input?.episodeId ?? ''))
    if (!episode?.download.filePath) return
    if (!isAllowedLocalFile(store, episode.download.filePath, [app.getPath('userData')])) return
    shell.showItemInFolder(episode.download.filePath)
  })
  handle<undefined, string | null>(IPC.downloadPickDir, async () => {
    const dir = await chooseDirectory(context.getWindow(), {
      title: '选择下载目录',
      properties: ['openDirectory', 'createDirectory']
    })
    if (!dir) return null
    store.updateSettings({ downloadDir: dir })
    store.flushNow()
    afterWrite()
    return dir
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

  /* ---------------- 设置 ---------------- */
  handle(IPC.settingsUpdate, async (input: { patch: Record<string, unknown> }) => {
    const patch = sanitizeSettingsPatch((input?.patch ?? {}) as never)
    const settings = store.updateSettings(patch)
    store.flushNow()
    afterWrite()
    context.onSettingsChanged?.(settings)
    return settings
  })
  handle(IPC.settingsReset, async () => {
    const defaults = defaultSettings(store.getSettings().downloadDir)
    store.updateSettings(defaults)
    store.flushNow()
    afterWrite()
    context.onSettingsChanged?.(defaults)
    return defaults
  })

  /* ---------------- 数据导出/导入 ---------------- */
  handle<undefined, { canceled: boolean; path?: string }>(IPC.exportOpml, async () => {
    const target = await saveAs(context.getWindow(), {
      title: '导出 OPML',
      defaultPath: join(app.getPath('documents'), `${APP_NAME}-订阅-${dateStamp()}.opml`),
      filters: [{ name: 'OPML', extensions: ['opml'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(target, context.feeds.exportOpml(), 'utf8')
    return { canceled: false, path: target }
  })
  handle<undefined, { canceled: boolean; imported: number; skipped: number; failed: Array<{ title: string; reason: string }> }>(
    IPC.importOpml,
    async () => {
      const source = await chooseFile(context.getWindow(), {
        title: '导入 OPML',
        properties: ['openFile'],
        filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }]
      })
      if (!source) return { canceled: true, imported: 0, skipped: 0, failed: [] }
      const xml = readFileSync(source, 'utf8')
      const imported = await context.feeds.importOpml(xml)
      afterWrite()
      return { canceled: false, ...imported }
    }
  )
  handle(IPC.migrateImport, async () => {
    const source = await chooseFile(context.getWindow(), {
      title: '从其他客户端迁移',
      properties: ['openFile'],
      filters: [
        { name: '订阅导出文件', extensions: ['opml', 'xml', 'json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    })
    if (!source) return { canceled: true }
    const content = readFileSync(source, 'utf8')
    const report = parseMigrationFile(content)
    const result = await context.feeds.importMigration(report)
    if (result.imported > 0) afterWrite()
    return { canceled: false, report, ...result }
  })

  handle<undefined, { canceled: boolean; path?: string }>(IPC.exportLibrary, async () => {
    const target = await saveAs(context.getWindow(), {
      title: '导出数据备份',
      defaultPath: join(app.getPath('documents'), `${APP_NAME}-数据备份-${dateStamp()}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!target) return { canceled: true }
    store.flushNow()
    copyFileSync(store.libraryFile, target)
    return { canceled: false, path: target }
  })
  handle<{ podcastId?: string | null }, { canceled: boolean; path?: string; episodeCount?: number; skipped?: number }>(
    IPC.exportProgress,
    async (input) => {
      const snapshot = store.snapshot()
      const file = buildProgressExport({
        podcasts: snapshot.podcasts,
        episodes: snapshot.episodes,
        history: snapshot.history,
        appVersion: snapshot.appVersion,
        exportedAt: new Date().toISOString(),
        podcastId: input?.podcastId ?? null
      })
      if (file.episodes.length === 0) {
        return { canceled: false, episodeCount: 0, skipped: 0 }
      }
      const target = await saveAs(context.getWindow(), {
        title: '导出进度 JSON',
        defaultPath: join(app.getPath('documents'), `${APP_NAME}-进度-${dateStamp()}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }]
      })
      if (!target) return { canceled: true }
      writeFileSync(`${target}.tmp`, JSON.stringify(file, null, 2), 'utf8')
      renameSync(`${target}.tmp`, target)
      return { canceled: false, path: target, episodeCount: file.counts.episodeCount, skipped: file.counts.skipped }
    }
  )

  handle(IPC.clearTraces, async (input: { history: boolean; caches: boolean }) => {
    store.clearTraces({ history: Boolean(input?.history) })
    store.flushNow()
    if (input?.caches) {
      try {
        await session.defaultSession.clearCache()
        context.transcripts.clearCache()
      } catch (error) {
        console.error('[ipc] 清理缓存失败', error)
      }
    }
    afterWrite()
  })

  /* ---------------- 应用/窗口 ---------------- */
  handle<undefined, string>(IPC.appVersion, () => context.appVersion)
  handle(IPC.appBuildInfo, async () => BUILD_INFO)
  handle(IPC.mediaProbe, async (input: { url: string }) => {
    const raw = typeof input?.url === 'string' ? input.url.trim() : ''
    const result = {
      ok: false,
      url: raw,
      host: '',
      status: null as number | null,
      contentType: null as string | null,
      contentLength: null as number | null,
      acceptRanges: null as string | null,
      finalUrl: null as string | null,
      referer: null as string | null,
      bodyPreview: null as string | null,
      error: null as string | null,
      attempts: [] as Array<{ profile: string; status: number | null; contentType: string | null; error: string | null; bodyPreview: string | null }>
    }
    let target: URL
    try {
      target = new URL(raw)
    } catch {
      return { ...result, error: 'invalid url' }
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return { ...result, error: 'unsupported protocol' }
    }
    const probeTarget = normalizeXimalayaAudioUrl(target.toString())
    result.host = new URL(probeTarget).hostname
    const headers: Record<string, string> = {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      accept: '*/*',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'sec-fetch-dest': 'audio',
      'sec-fetch-mode': 'no-cors',
      'sec-fetch-site': 'cross-site',
      range: 'bytes=0-1023'
    }
    headers.referer = /(^|\.)(ximalaya|xmcdn)\.com$/i.test(new URL(probeTarget).hostname)
      ? 'https://www.ximalaya.com/'
      : `${target.protocol}//${target.host}/`
    result.referer = headers.referer
    const targetUrl = new URL(probeTarget)
    for (const profile of mediaHeaderProfiles(targetUrl)) {
      const attemptHeaders: Record<string, string> = { ...profile.headers, range: 'bytes=0-1023' }
      const attempt: { profile: string; status: number | null; contentType: string | null; error: string | null; bodyPreview: string | null } = {
        profile: profile.id,
        status: null,
        contentType: null,
        error: null,
        bodyPreview: null
      }
      try {
        const response = await net.fetch(probeTarget, { headers: attemptHeaders, redirect: 'follow' })
        attempt.status = response.status
        attempt.contentType = response.headers.get('content-type')
        const ok = response.ok || response.status === 206
        const type = (attempt.contentType ?? '').toLowerCase()
        if (!ok || type.includes('text/') || type.includes('json')) {
          try {
            attempt.bodyPreview = (await response.text()).slice(0, 300)
          } catch {
            /* ignore */
          }
        } else {
          try {
            await response.body?.cancel()
          } catch {
            /* ignore */
          }
        }
        if (ok && result.status === null) {
          result.status = response.status
          result.ok = true
          result.contentType = attempt.contentType
          const length = response.headers.get('content-length')
          result.contentLength = length ? Number(length) : null
          result.acceptRanges = response.headers.get('accept-ranges')
          result.finalUrl = response.url || probeTarget
          result.bodyPreview = attempt.bodyPreview
        }
      } catch (error) {
        attempt.error = error instanceof Error ? error.message : String(error)
      }
      result.attempts.push(attempt)
    }
    if (!result.ok) {
      const last = result.attempts[result.attempts.length - 1]
      result.status = last?.status ?? null
      result.contentType = last?.contentType ?? null
      result.bodyPreview = last?.bodyPreview ?? null
      result.finalUrl = probeTarget
    }
    return result
  })

  const buildDiagnosticsPayload = (): Record<string, unknown> => {
    const userData = app.getPath('userData')
    const libraryFile = join(userData, 'library.json')
    const snapshot = context.getSnapshot()
    const backupsDir = join(userData, 'backups')
    const backups = existsSync(backupsDir)
      ? readdirSync(backupsDir)
          .filter((name) => name.endsWith('.json'))
          .map((name) => {
            try {
              const stats = statSync(join(backupsDir, name))
              return { fileName: name, size: stats.size, mtime: stats.mtimeMs, kind: classifyBackupFile(name) }
            } catch {
              return null
            }
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => b.mtime - a.mtime)
      : []
  return buildDiagnostics({
      build: BUILD_INFO,

      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? '',
      chromeVersion: process.versions.chrome ?? '',
      nodeVersion: process.versions.node ?? '',
      platform: process.platform,
      arch: process.arch,
      osRelease: osRelease(),
      schemaVersion: snapshot.schemaVersion,
      counts: {
        podcasts: snapshot.podcasts.length,
        episodes: snapshot.episodes.length,
        notes: snapshot.notes.length,
        history: snapshot.history.length,
        downloads: snapshot.episodes.filter((episode) => episode.download.state === 'done').length
      },
      settings: { ...store.getSettings() },
      paths: { userData, downloadDir: store.getSettings().downloadDir },
      libraryBytes: existsSync(libraryFile) ? statSync(libraryFile).size : 0,
      backups,
      asr: context.asr?.manager.status() ?? null,
      logs: mainLogs(),
      generatedAt: new Date().toISOString()
  })
  }

  handle(IPC.diagnosticsExport, async () => {
    const diagnostics = buildDiagnosticsPayload()
    const target = await saveAs(context.getWindow(), {
      title: '导出诊断信息',
      defaultPath: join(app.getPath('documents'), `shiyin-diagnostics-${new Date().toISOString().slice(0, 10)}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!target) return { canceled: true }
    writeFileSync(`${target}.tmp`, JSON.stringify(diagnostics, null, 2), 'utf8')
    renameSync(`${target}.tmp`, target)
    return { canceled: false, path: target }
  })

  handle(IPC.diagnosticsCopySummary, async () => {
    const userData = app.getPath('userData')
    const libraryFile = join(userData, 'library.json')
    const snapshot = context.getSnapshot()
    const backupsDir = join(userData, 'backups')
    const backups = existsSync(backupsDir)
      ? readdirSync(backupsDir)
          .filter((name) => name.endsWith('.json'))
          .map((name) => {
            try {
              const stats = statSync(join(backupsDir, name))
              return { fileName: name, size: stats.size, mtime: stats.mtimeMs, kind: classifyBackupFile(name) }
            } catch {
              return null
            }
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => b.mtime - a.mtime)
      : []
    const summary = buildDiagnosticsSummary({
      build: BUILD_INFO,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? '',
      chromeVersion: process.versions.chrome ?? '',
      nodeVersion: process.versions.node ?? '',
      platform: process.platform,
      arch: process.arch,
      osRelease: osRelease(),
      schemaVersion: snapshot.schemaVersion,
      counts: {
        podcasts: snapshot.podcasts.length,
        episodes: snapshot.episodes.length,
        notes: snapshot.notes.length,
        history: snapshot.history.length,
        downloads: snapshot.episodes.filter((episode) => episode.download.state === 'done').length
      },
      settings: { ...store.getSettings() },
      paths: { userData, downloadDir: store.getSettings().downloadDir },
      libraryBytes: existsSync(libraryFile) ? statSync(libraryFile).size : 0,
      backups,
      asr: context.asr?.manager.status() ?? null,
      logs: mainLogs(),
      generatedAt: new Date().toISOString()
    })
    clipboard.writeText(summary)
    return summary
  })

  handle(IPC.backupsList, async () => {
    const dir = join(app.getPath('userData'), 'backups')
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const path = join(dir, name)
        try {
          const stats = statSync(path)
          let schemaVersion: number | null = null
          try {
            const parsed = JSON.parse(readFileSync(path, 'utf8')) as { schemaVersion?: number }
            schemaVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : null
          } catch {
            schemaVersion = null
          }
          return { fileName: name, size: stats.size, mtime: stats.mtimeMs, kind: classifyBackupFile(name), schemaVersion }
        } catch {
          return null
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .sort((a, b) => b.mtime - a.mtime)
  })

  handle(IPC.backupsRestore, async (input: { fileName: string }) => {
    const fileName = typeof input?.fileName === 'string' ? input.fileName : ''
    if (!fileName || fileName !== basename(fileName) || !fileName.endsWith('.json')) {
      throw new AppError('validation', 'invalid backup file')
    }
    const dir = join(app.getPath('userData'), 'backups')
    const source = join(dir, fileName)
    if (!existsSync(source)) throw new AppError('validation', 'backup not found')
    const content = readFileSync(source)
    let parsed: { schemaVersion?: number }
    try {
      parsed = JSON.parse(content.toString('utf8')) as { schemaVersion?: number }
    } catch {
      throw new AppError('validation', 'backup is not valid JSON')
    }
    if (parsed.schemaVersion !== 5) throw new AppError('validation', 'backup schema is not v5')
    const safetyName = `library-pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    const safetyPath = join(dir, safetyName)
    const libraryFile = join(app.getPath('userData'), 'library.json')
    if (existsSync(libraryFile)) {
      writeFileSync(`${safetyPath}.tmp`, readFileSync(libraryFile))
      renameSync(`${safetyPath}.tmp`, safetyPath)
    }
    writeFileSync(`${libraryFile}.tmp`, content)
    renameSync(`${libraryFile}.tmp`, libraryFile)
    store.load()
    context.broadcastSnapshot()
    return { ok: true, safetyBackup: safetyName }
  })

  handle(IPC.backupsOpenFolder, async () => {
    const dir = join(app.getPath('userData'), 'backups')
    mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })

  handle(IPC.appCopyText, async (input: { text: string }) => {
    clipboard.writeText(typeof input?.text === 'string' ? input.text : '')
  })

  handle(IPC.openExternal, async (input: { url: string }) => {
    const url = String(input?.url ?? '')
    if (!/^https?:\/\//i.test(url)) return
    await shell.openExternal(url)
  })
  handle(IPC.revealPath, async (input: { path: string }) => {
    const target = String(input?.path ?? '')
    if (!isAllowedLocalFile(store, target, [app.getPath('userData')])) return
    shell.showItemInFolder(target)
  })

  /* ---------------- 迷你播放器 / 播放器状态广播 ---------------- */
  ipcMain.on(IPC.playerPublish, (_event, state: PlayerBroadcast) => {
    if (!state || typeof state !== 'object') return
    context.miniWindow?.push(state)
  })
  handle<undefined, PlayerBroadcast | null>(IPC.playerGetLast, () => context.miniWindow?.getLast() ?? null)
  handle<undefined, boolean>(IPC.miniToggle, () => context.miniWindow?.toggle() ?? false)
  handle<undefined, boolean>(IPC.miniIsOpen, () => context.miniWindow?.isOpen() ?? false)
  ipcMain.on(IPC.miniShowMain, () => {
    context.miniWindow?.showMain()
  })
  ipcMain.on(IPC.miniClose, () => {
    context.miniWindow?.close()
  })
  ipcMain.on(IPC.miniCommand, (_event, payload: { command?: PlayerCommand; seekTo?: number }) => {
    const allowed: PlayerCommand[] = ['play-pause', 'next', 'prev', 'seek-forward', 'seek-back', 'seek-to', 'show-main']
    if (!payload || typeof payload.command !== 'string' || !allowed.includes(payload.command)) return
    if (payload.command === 'show-main') {
      context.miniWindow?.showMain()
      return
    }
    const seekTo = typeof payload.seekTo === 'number' && Number.isFinite(payload.seekTo) ? payload.seekTo : undefined
    context.miniWindow?.dispatchCommand(payload.command, seekTo)
  })

  // preload 使用 ipcRenderer.send，因此这里必须用 ipcMain.on（handle 只响应 invoke）
  ipcMain.on(IPC.winMinimize, () => {
    context.getWindow()?.minimize()
  })
  ipcMain.handle(IPC.winToggleMaximize, () => {
    const window = context.getWindow()
    if (!window) return false
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
    return window.isMaximized()
  })
  ipcMain.on(IPC.winClose, () => {
    if (context.closeWindow) context.closeWindow()
    else context.getWindow()?.close()
  })
  ipcMain.handle(IPC.winIsMaximized, () => context.getWindow()?.isMaximized() ?? false)
}

/** 播放列表 → 单集列表（手动按保存顺序；智能按规则求值不在此处理）。 */
function resolvePlaylistEpisodes(store: LibraryStore, playlist: { kind: string; episodeIds: string[] }): Episode[] {
  if (playlist.kind !== 'manual') return []
  const output: Episode[] = []
  for (const episodeId of playlist.episodeIds) {
    const episode = store.getEpisode(episodeId)
    if (episode) output.push(episode)
  }
  return output
}

function pickPodcastPatch(patch: Record<string, unknown>): Partial<Podcast> {  const output: Partial<Podcast> = {}
  if (typeof patch.fetchIntervalMin === 'number') {
    output.fetchIntervalMin = Math.max(0, Math.min(24 * 60, Math.round(patch.fetchIntervalMin)))
  }
  if (typeof patch.autoDownload === 'boolean') output.autoDownload = patch.autoDownload
  if (typeof patch.autoDownloadLimit === 'number') {
    output.autoDownloadLimit = Math.max(1, Math.min(50, Math.round(patch.autoDownloadLimit)))
  }
  if (typeof patch.title === 'string') output.title = patch.title
  if (Array.isArray(patch.tags)) output.tags = patch.tags.map(String).slice(0, 20)
  return output
}

async function chooseDirectory(
  window: BrowserWindow | null,
  options: Electron.OpenDialogOptions
): Promise<string | null> {
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
}

async function chooseFile(window: BrowserWindow | null, options: Electron.OpenDialogOptions): Promise<string | null> {
  return chooseDirectory(window, options)
}

async function saveAs(window: BrowserWindow | null, options: Electron.SaveDialogOptions): Promise<string | null> {
  const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  return result.filePath
}

function dateStamp(): string {
  const now = new Date()
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
}
