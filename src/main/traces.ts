import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { TraceCategory, TraceClearResult, TraceScan } from '@shared/contracts'
import type { LibraryStore } from './store/library-store'
import { DownloadManifest } from './download/manifest'
import type { TranscriptService } from './transcript-service'
import type { CoverCache } from './cover-cache'

/**
 * 痕迹清理服务（REQ-12-004）。
 *
 * 类别（默认只清理可重建项）：
 * - `history`：播放历史（正式数据，显式勾选）
 * - `cache`：Chromium 封面/元数据 HTTP 缓存（可重建）
 * - `tempFiles`：`.part` 临时文件 + 下载清单中的孤儿文件（可重建，仅我们创建过的路径）
 * - `transcripts`：字幕缓存（可重建）
 * - `orphanEpisodes`：已取消订阅且无用户状态（无进度、未收藏、未归档）的单集（正式数据，显式勾选）
 *
 * 删除失败会逐项报告，不会显示虚假成功（AC-2）。
 */
export interface TraceDeps {
  store: LibraryStore
  transcripts: TranscriptService
  manifest: DownloadManifest
  coverCache: CoverCache
  downloadDir: string
  getCacheSize: () => Promise<number>
  clearCache: () => Promise<void>
}

interface TempFile {
  path: string
  bytes: number
}

export class TraceService {
  private readonly deps: TraceDeps

  constructor(deps: TraceDeps) {
    this.deps = deps
  }

  private listPartFiles(): TempFile[] {
    const output: TempFile[] = []
    const walk = (dir: string, depth: number): void => {
      if (depth > 6 || !existsSync(dir)) return
      let names: string[] = []
      try {
        names = readdirSync(dir)
      } catch {
        return
      }
      for (const name of names) {
        const path = join(dir, name)
        try {
          const stat = statSync(path)
          if (stat.isDirectory()) walk(path, depth + 1)
          else if (name.toLowerCase().endsWith('.part')) output.push({ path, bytes: stat.size })
        } catch {
          /* 跳过不可读项 */
        }
      }
    }
    walk(this.deps.downloadDir, 0)
    return output
  }

  private listManifestOrphans(): TempFile[] {
    const filePathById = new Map<string, string | null>()
    for (const episode of this.deps.store.raw().episodes) filePathById.set(episode.id, episode.download.filePath)
    const output: TempFile[] = []
    for (const entry of this.deps.manifest.orphans(filePathById)) {
      try {
        if (!existsSync(entry.filePath)) continue
        output.push({ path: entry.filePath, bytes: statSync(entry.filePath).size })
      } catch {
        /* 跳过 */
      }
    }
    return output
  }

  private orphanEpisodes(): Array<{ id: string; bytes: number }> {
    const subscribed = new Set(this.deps.store.raw().podcasts.map((podcast) => podcast.id))
    return this.deps.store
      .raw()
      .episodes.filter((episode) => !subscribed.has(episode.podcastId) && !hasUserState(episode))
      .map((episode) => ({ id: episode.id, bytes: episode.download.bytes }))
  }

  private listTranscriptFiles(): Array<{ path: string; bytes: number }> {
    const dir = this.deps.transcripts.cacheDir
    if (!existsSync(dir)) return []
    try {
      return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => {
          const path = join(dir, name)
          try {
            return { path, bytes: statSync(path).size }
          } catch {
            return { path, bytes: 0 }
          }
        })
    } catch {
      return []
    }
  }

  async scan(): Promise<TraceScan> {
    const parts = this.listPartFiles()
    const orphanFiles = this.listManifestOrphans()
    const tempCount = parts.length + orphanFiles.length
    const tempBytes = [...parts, ...orphanFiles].reduce((sum, file) => sum + file.bytes, 0)
    const transcripts = this.listTranscriptFiles()
    const covers = this.deps.coverCache.scan()
    const orphanEpisodes = this.orphanEpisodes()
    const cacheBytes = await this.deps.getCacheSize().catch(() => 0)
    return {
      categories: [
        { id: 'history', count: this.deps.store.raw().history.length, bytes: 0 },
        { id: 'cache', count: cacheBytes > 0 ? 1 : 0, bytes: cacheBytes },
        { id: 'covers', count: covers.count, bytes: covers.bytes },
        { id: 'tempFiles', count: tempCount, bytes: tempBytes },
        { id: 'transcripts', count: transcripts.length, bytes: transcripts.reduce((sum, file) => sum + file.bytes, 0) },
        {
          id: 'orphanEpisodes',
          count: orphanEpisodes.length,
          bytes: orphanEpisodes.reduce((sum, episode) => sum + Math.max(0, episode.bytes), 0)
        }
      ]
    }
  }

  async clear(categories: TraceCategory[]): Promise<TraceClearResult> {
    const selected = new Set(categories)
    const deleted: TraceClearResult['deleted'] = []
    const failures: TraceClearResult['failures'] = []

    if (selected.has('history')) {
      const count = this.deps.store.raw().history.length
      this.deps.store.clearTraces({ history: true })
      this.deps.store.flushNow()
      deleted.push({ id: 'history', count, bytes: 0 })
    }

    if (selected.has('cache')) {
      try {
        const bytes = await this.deps.getCacheSize().catch(() => 0)
        await this.deps.clearCache()
        deleted.push({ id: 'cache', count: bytes > 0 ? 1 : 0, bytes })
      } catch (error) {
        failures.push({ id: 'cache', path: 'Chromium cache', error: error instanceof Error ? error.message : String(error) })
      }
    }

    if (selected.has('covers')) {
      const removed = this.deps.coverCache.clear()
      deleted.push({ id: 'covers', count: removed.count, bytes: removed.bytes })
    }

    if (selected.has('tempFiles')) {
      let count = 0
      let bytes = 0
      const files = [...this.listPartFiles(), ...this.listManifestOrphans()]
      for (const file of files) {
        try {
          unlinkSync(file.path)
          count += 1
          bytes += file.bytes
          this.deps.manifest.forget(file.path)
        } catch (error) {
          failures.push({ id: 'tempFiles', path: file.path, error: error instanceof Error ? error.message : String(error) })
        }
      }
      deleted.push({ id: 'tempFiles', count, bytes })
    }

    if (selected.has('transcripts')) {
      const files = this.listTranscriptFiles()
      let count = 0
      let bytes = 0
      for (const file of files) {
        try {
          unlinkSync(file.path)
          count += 1
          bytes += file.bytes
        } catch (error) {
          failures.push({ id: 'transcripts', path: file.path, error: error instanceof Error ? error.message : String(error) })
        }
      }
      deleted.push({ id: 'transcripts', count, bytes })
    }

    if (selected.has('orphanEpisodes')) {
      const removed = this.deps.store.pruneUnsubscribedEpisodes()
      this.deps.store.flushNow()
      deleted.push({ id: 'orphanEpisodes', count: removed, bytes: 0 })
    }

    return { deleted, failures }
  }
}

export function hasUserState(episode: {
  progress: { positionSec: number; completed: boolean; playCount: number; lastPlayedAt: number } | null
  starred: boolean
  archived: boolean
}): boolean {
  if (episode.starred || episode.archived) return true
  if (!episode.progress) return false
  return (
    episode.progress.positionSec > 0 ||
    episode.progress.completed ||
    episode.progress.playCount > 0 ||
    episode.progress.lastPlayedAt > 0
  )
}
