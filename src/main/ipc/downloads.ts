import { app, shell } from 'electron'
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { IPC } from '@shared/contracts'
import { buildStorageReport, deleteStorageFiles, resolveStoredPath } from '../download/storage'
import { isAllowedLocalFile } from '../lib/paths'
import { chooseDirectory, type IpcRegistrar } from './helpers'

/** 注册下载队列、存储报表、文件清理与目录选择相关 IPC。 */
export function registerDownloadIpc({ context, handle, afterWrite }: IpcRegistrar): void {
  const { store } = context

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
      clearRecord: (episodeId) =>
        store.setDownload(episodeId, { state: 'none', filePath: null, bytes: 0, totalBytes: 0, error: null })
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
        .raw()
        .episodes.filter((episode) => episode.download.state === 'done' && episode.download.filePath)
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
}
