import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TranscriptResult } from '@shared/contracts'
import {
  formatTranscript,
  guessFormat,
  parseTranscript,
  type TranscriptCue,
  type TranscriptFormat
} from '@shared/transcript'
import { AppError } from './lib/errors'
import { fetchText } from './lib/http'
import type { LibraryStore } from './store/library-store'

/**
 * 字幕 / 逐字稿服务（REQ-06-004 / 06-006）。
 *
 * 数据来源优先级：本地导入缓存 > 发布者 transcriptUrl（网络）> 报错。
 * 缓存为 `<userData>/data/transcripts/<episodeId>.json`（注意不能放 `cache/`：
 * Windows 下与 Chromium 的 `Cache` 目录同名，会被浏览器进程管理/清空）。
 * 缓存不是正式数据，可通过「清理痕迹」删除；不写入 library.json，避免 schema 变更。
 */

interface CacheFile {
  format: TranscriptFormat
  cues: TranscriptCue[]
  updatedAt: number
  source: 'network' | 'import' | 'local-asr'
}

export class TranscriptService {
  private readonly store: LibraryStore
  readonly cacheDir: string

  constructor(store: LibraryStore, cacheDir: string) {
    this.store = store
    this.cacheDir = cacheDir
    mkdirSync(cacheDir, { recursive: true })
  }

  private cachePath(episodeId: string): string {
    return join(this.cacheDir, `${episodeId.replace(/[^\w-]/g, '_')}.json`)
  }

  private readCache(episodeId: string): CacheFile | null {
    const path = this.cachePath(episodeId)
    if (!existsSync(path)) return null
    try {
      const data = JSON.parse(readFileSync(path, 'utf8')) as CacheFile
      if (!Array.isArray(data.cues) || data.cues.length === 0) return null
      return data
    } catch {
      return null
    }
  }

  /** 保存本地转写结果（REQ-06-001/06-002，实验批）；空字幕不写缓存。 */
  saveLocal(episodeId: string, cues: TranscriptCue[]): number {
    if (!this.store.getEpisode(episodeId)) throw new AppError('validation', '单集不存在')
    if (!Array.isArray(cues) || cues.length === 0) return 0
    this.writeCache(episodeId, 'json', cues, 'local-asr')
    return cues.length
  }

  private writeCache(episodeId: string, format: TranscriptFormat, cues: TranscriptCue[], source: CacheFile['source']): void {
    const payload: CacheFile = { format, cues, updatedAt: Date.now(), source }
    writeFileSync(this.cachePath(episodeId), JSON.stringify(payload), 'utf8')
  }

  private describe(episodeId: string): { episodeTitle: string; podcastTitle: string } {
    const episode = this.store.getEpisode(episodeId)
    if (!episode) throw new AppError('validation', '单集不存在')
    const podcast = this.store.getPodcast(episode.podcastId)
    return { episodeTitle: episode.title, podcastTitle: podcast?.title ?? '' }
  }

  /** 加载字幕：缓存优先，其次抓取发布者字幕地址。 */
  async load(episodeId: string): Promise<TranscriptResult> {
    const episode = this.store.getEpisode(episodeId)
    if (!episode) throw new AppError('validation', '单集不存在')
    const meta = this.describe(episodeId)
    const cached = this.readCache(episodeId)
    if (cached) {
      return { episodeId, ...meta, format: cached.format, cues: cached.cues, source: 'cache' }
    }
    if (!episode.transcriptUrl) {
      throw new AppError('validation', '这集没有发布者提供的字幕；可以手动导入字幕文件')
    }
    const text = await fetchText(episode.transcriptUrl, { timeoutMs: 20_000, maxBytes: 8 * 1024 * 1024 })
    const parsed = parseTranscript(text)
    if (parsed.cues.length === 0) throw new AppError('invalidFeed', '字幕为空或格式无法解析')
    this.writeCache(episodeId, parsed.format, parsed.cues, 'network')
    return { episodeId, ...meta, format: parsed.format, cues: parsed.cues, source: 'network' }
  }

  /** 从本地文件导入字幕（VTT/SRT/JSON），覆盖缓存。 */
  importFromFile(episodeId: string, filePath: string): number {
    if (!this.store.getEpisode(episodeId)) throw new AppError('validation', '单集不存在')
    const content = readFileSync(filePath, 'utf8')
    const format = guessFormat(filePath, content)
    const parsed = parseTranscript(content)
    if (parsed.cues.length === 0) throw new AppError('invalidFeed', '字幕为空或格式无法解析')
    this.writeCache(episodeId, format, parsed.cues, 'import')
    return parsed.cues.length
  }

  /** 导出为指定格式文本（由调用方负责保存对话框与写文件）。 */
  async renderExport(episodeId: string, format: TranscriptFormat): Promise<{ count: number; content: string }> {
    const result = await this.load(episodeId)
    return { count: result.cues.length, content: formatTranscript(result.cues, format) }
  }

  /** 清理缓存（「清理痕迹」时调用）。 */
  clearCache(): void {
    try {
      for (const name of readdirSync(this.cacheDir)) {
        if (name.endsWith('.json')) unlinkSync(join(this.cacheDir, name))
      }
    } catch {
      /* 忽略 */
    }
  }
}
