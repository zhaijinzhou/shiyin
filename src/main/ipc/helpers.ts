import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { release as osRelease } from 'node:os'
import { join } from 'node:path'
import type { AppEvent, Episode, LibrarySnapshot, Podcast, Settings } from '@shared/contracts'
import { classifyBackupFile } from '@shared/backup'
import { BUILD_INFO } from '@shared/build-info'
import type { ItunesCatalog } from '../catalog/itunes'
import type { ChapterService } from '../chapter-service'
import type { CoverCache } from '../cover-cache'
import type { DownloadManager } from '../download/downloader'
import type { DownloadManifest } from '../download/manifest'
import type { FeedService } from '../feed/service'
import { localizeError } from '../lib/errors'
import type { LocalImportService } from '../local-import'
import { mainLogs } from '../logging'
import type { MiniPlayerWindow } from '../mini-window'
import type { NoteSyncService } from '../notes/sync'
import type { SearchService } from '../search-service'
import type { LibraryStore } from '../store/library-store'
import type { TraceService } from '../traces'
import type { AsrManager } from '../transcribe/manager'
import type { AsrModelDownloader } from '../transcribe/model-download'
import type { TranscriptService } from '../transcript-service'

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

export type Handler<TInput, TOutput> = (input: TInput) => Promise<TOutput> | TOutput

export interface IpcRegistrar {
  context: IpcContext
  handle: <TInput, TOutput>(channel: string, handler: Handler<TInput, TOutput>) => void
  afterWrite: () => LibrarySnapshot
}

export function createIpcRegistrar(context: IpcContext): IpcRegistrar {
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

  return { context, handle, afterWrite }
}

/** 播放列表 → 单集列表（手动按保存顺序；智能按规则求值不在此处理）。 */
export function resolvePlaylistEpisodes(
  store: LibraryStore,
  playlist: { kind: string; episodeIds: string[] }
): Episode[] {
  if (playlist.kind !== 'manual') return []
  const output: Episode[] = []
  for (const episodeId of playlist.episodeIds) {
    const episode = store.getEpisode(episodeId)
    if (episode) output.push(episode)
  }
  return output
}

export function pickPodcastPatch(patch: Record<string, unknown>): Partial<Podcast> {
  const output: Partial<Podcast> = {}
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

export async function chooseDirectory(
  window: BrowserWindow | null,
  options: Electron.OpenDialogOptions
): Promise<string | null> {
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
}

export async function chooseFile(
  window: BrowserWindow | null,
  options: Electron.OpenDialogOptions
): Promise<string | null> {
  return chooseDirectory(window, options)
}

export async function saveAs(
  window: BrowserWindow | null,
  options: Electron.SaveDialogOptions
): Promise<string | null> {
  const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  return result.filePath
}

export function dateStamp(): string {
  const now = new Date()
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
}

export function collectDiagnosticsInput(context: IpcContext) {
  const { store } = context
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

  return {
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
  }
}
