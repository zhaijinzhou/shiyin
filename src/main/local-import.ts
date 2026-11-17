import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { LocalImportEntry, LocalImportPick, LocalImportResult } from '@shared/contracts'
import { LOCAL_IMPORT_PODCAST_ID } from '@shared/contracts'
import { AppError } from './lib/errors'
import type { LibraryStore } from './store/library-store'

/**
 * 本地音频导入（REQ-05-010）。
 *
 * 把用户磁盘上的 mp3/m4a/wav/ogg/flac/aac 复制到下载目录的 `Imported/` 子目录，
 * 以单集形式入「本地导入」节目（`isLocalImport = true`），复用现有：
 * - 播放（自定义协议 + 路径白名单）；
 * - 断点续播（progress）；
 * - 文件缺失检测（启动时标记「文件缺失」而不是静默消失）。
 *
 * 采用「复制」而不是引用原路径：原文件被移动/删除后，库内仍保留独立副本；
 * 同时避免用户清理桌面时误删。文件已存在同名时自动追加序号。
 */

export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus']

export function isSupportedAudioFile(fileName: string): boolean {
  return AUDIO_EXTENSIONS.includes(extname(fileName).slice(1).toLowerCase())
}

/** 从文件名生成默认标题（去扩展名、替换下划线）。 */
export function defaultTitleFor(filePath: string): string {
  const name = basename(filePath)
  const stem = name.slice(0, name.length - extname(name).length)
  return stem.replace(/[_]+/g, ' ').trim() || name
}

function uniqueName(dir: string, name: string): string {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let candidate = name
  let index = 2
  while (existsSync(join(dir, candidate))) {
    candidate = `${stem} (${index})${ext}`
    index += 1
  }
  return candidate
}

export class LocalImportService {
  private readonly store: LibraryStore

  constructor(store: LibraryStore) {
    this.store = store
  }

  /** 校验并返回待导入清单（由 IPC 选择文件后调用）。 */
  describe(paths: string[]): LocalImportPick[] {
    const output: LocalImportPick[] = []
    for (const path of paths) {
      if (!existsSync(path)) continue
      if (!isSupportedAudioFile(path)) continue
      const { statSync } = require('node:fs') as typeof import('node:fs')
      output.push({
        path,
        name: basename(path),
        size: statSync(path).size,
        title: defaultTitleFor(path)
      })
    }
    return output
  }

  /** 复制文件并创建单集；返回导入结果。 */
  importFiles(entries: LocalImportEntry[]): LocalImportResult {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new AppError('validation', '没有可导入的音频文件')
    }
    const { statSync } = require('node:fs') as typeof import('node:fs')
    // 先校验：全部无效时直接报错，避免创建空节目
    const valid = entries.filter((entry) => {
      const source = String(entry.path ?? '')
      return Boolean(source) && existsSync(source) && isSupportedAudioFile(source)
    })
    if (valid.length === 0) {
      throw new AppError('validation', '没有可导入的音频文件（文件不存在或格式不支持）')
    }
    const importDir = join(this.store.getSettings().downloadDir, 'Imported')
    mkdirSync(importDir, { recursive: true })
    const podcast = this.store.ensureLocalImportPodcast()
    const now = Date.now()
    const created: Array<{
      id: string
      title: string
      filePath: string
      bytes: number
      coverUrl: string
      pubDate: number
    }> = []
    let skipped = entries.length - valid.length
    for (const [index, entry] of valid.entries()) {
      const source = String(entry.path ?? '')
      const size = statSync(source).size
      const fileName = uniqueName(importDir, basename(source))
      const target = join(importDir, fileName)
      try {
        copyFileSync(source, target)
      } catch {
        skipped += 1
        continue
      }
      const title = String(entry.title ?? '').trim() || defaultTitleFor(source)
      const id = `local_${now.toString(36)}_${index}_${Math.random().toString(36).slice(2, 7)}`
      created.push({
        id,
        title: title.slice(0, 200),
        filePath: target,
        bytes: size,
        coverUrl: String(entry.coverUrl ?? '').slice(0, 500),
        pubDate: now - index
      })
    }
    if (created.length === 0) {
      throw new AppError('validation', '复制文件失败，没有导入任何音频')
    }
    const imported = this.store.addLocalImportedEpisodes(podcast.id, created)
    return { podcastId: podcast.id, imported, skipped }
  }
}

/** 启动时检测本地导入文件缺失（纯查询，便于单测）。 */
export function findMissingLocalImports(
  episodes: Array<{
    id: string
    isLocalImport?: boolean
    download: { state: string; filePath: string | null }
  }>,
  exists: (path: string) => boolean = existsSync
): string[] {
  const missing: string[] = []
  for (const episode of episodes) {
    if (!episode.isLocalImport || episode.download.state !== 'done') continue
    if (!episode.download.filePath || !exists(episode.download.filePath)) missing.push(episode.id)
  }
  return missing
}

export { LOCAL_IMPORT_PODCAST_ID }
