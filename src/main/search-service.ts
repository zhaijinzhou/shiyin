import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { LibrarySnapshot, SearchResponse } from '@shared/contracts'
import { buildSearchResponse, tokenizeQuery, type TranscriptSearchDoc } from '@shared/search'
import type { TranscriptCue } from '@shared/transcript'
import type { LibraryStore } from './store/library-store'

/**
 * 主进程全文搜索服务（REQ-06-005）。
 *
 * - 元数据来自 library.json（内存快照），不产生额外索引文件；
 * - 字幕来自 `<userData>/data/transcripts/*.json`（本地转写/导入/网络字幕缓存），
 *   按 mtime 取最近 N 个文件，避免大库每次全量读盘；
 * - 大小写不敏感、多关键词 AND；结果按类限制条数并标记 truncated。
 *
 * 隐私：全部在本机内存完成，不发网络请求。
 */
export interface SearchServiceDeps {
  store: LibraryStore
  transcriptCacheDir: string
  /** 最多扫描多少个字幕缓存文件（按修改时间倒序），默认 300。 */
  maxTranscriptFiles?: number
  now?: () => number
}

export class SearchService {
  private readonly deps: SearchServiceDeps
  private cachedDocs: { at: number; docs: TranscriptSearchDoc[] } | null = null
  private readonly now: () => number

  constructor(deps: SearchServiceDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
  }

  /** 字幕缓存发生变化（本地转写/导入/网络抓取）后调用，避免旧结果。 */
  invalidate(): void {
    this.cachedDocs = null
  }

  query(input: { query: string; limitPerKind?: number }): SearchResponse {
    const startedAt = this.now()
    const tokens = tokenizeQuery(input.query ?? '')
    if (tokens.length === 0) {
      return { query: input.query ?? '', hits: [], counts: { episode: 0, podcast: 0, note: 0, transcript: 0 }, truncated: false, tookMs: 0 }
    }
    const snapshot: LibrarySnapshot = this.deps.store.snapshot()
    const result = buildSearchResponse({
      query: input.query,
      episodes: snapshot.episodes,
      podcasts: snapshot.podcasts,
      notes: snapshot.notes,
      transcripts: this.transcriptDocs(),
      limitPerKind: input.limitPerKind
    })
    return { ...result, tookMs: this.now() - startedAt }
  }

  /** 读取字幕缓存（带 30s 缓存；文件数上限防大库卡顿）。 */
  private transcriptDocs(): TranscriptSearchDoc[] {
    const now = this.now()
    if (this.cachedDocs && now - this.cachedDocs.at < 30_000) return this.cachedDocs.docs
    const dir = this.deps.transcriptCacheDir
    const docs: TranscriptSearchDoc[] = []
    if (existsSync(dir)) {
      const snapshot = this.deps.store.snapshot()
      const episodeByKey = new Map<string, { id: string; title: string; podcastTitle: string }>()
      const podcastTitle = new Map(snapshot.podcasts.map((podcast) => [podcast.id, podcast.title]))
      for (const episode of snapshot.episodes) {
        episodeByKey.set(episode.id.replace(/[^\w-]/g, '_'), {
          id: episode.id,
          title: episode.title,
          podcastTitle: podcastTitle.get(episode.podcastId) ?? ''
        })
      }
      const files = readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => {
          const path = join(dir, name)
          return { path, mtime: statSync(path).mtimeMs }
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, this.deps.maxTranscriptFiles ?? 300)
      for (const file of files) {
        const key = file.path.split(/[\\/]/).pop()?.replace(/\.json$/, '') ?? ''
        const episode = episodeByKey.get(key)
        if (!episode) continue
        try {
          const parsed = JSON.parse(readFileSync(file.path, 'utf8')) as { cues?: TranscriptCue[] }
          if (!Array.isArray(parsed.cues) || parsed.cues.length === 0) continue
          docs.push({ episodeId: episode.id, episodeTitle: episode.title, podcastTitle: episode.podcastTitle, cues: parsed.cues })
        } catch {
          /* 损坏缓存忽略 */
        }
      }
    }
    this.cachedDocs = { at: now, docs }
    return docs
  }
}
