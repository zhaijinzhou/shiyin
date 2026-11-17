import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Feed 条件请求缓存（REQ-02-007）：记录每个 feed 的 ETag / Last-Modified，
 * 用于下次刷新时发送 `If-None-Match` / `If-Modified-Since`。
 *
 * 存放在 `<userData>/data/feed-cache.json`；属于可重建数据，损坏时静默重建，
 * 不作为正式数据参与 schema 迁移。
 */
export interface FeedValidators {
  etag: string | null
  lastModified: string | null
  updatedAt: number
}

interface CacheFile {
  version: 1
  feeds: Record<string, FeedValidators>
}

export class FeedConditionalCache {
  private readonly filePath: string
  private data: CacheFile | null = null
  private dirty = false

  constructor(filePath: string) {
    this.filePath = filePath
  }

  private load(): CacheFile {
    if (this.data) return this.data
    if (!existsSync(this.filePath)) {
      this.data = { version: 1, feeds: {} }
      return this.data
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as CacheFile
      this.data = parsed && typeof parsed === 'object' && parsed.feeds ? parsed : { version: 1, feeds: {} }
    } catch {
      this.data = { version: 1, feeds: {} }
    }
    return this.data
  }

  private save(): void {
    if (!this.dirty) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temp = `${this.filePath}.tmp`
      writeFileSync(temp, JSON.stringify(this.load()), 'utf8')
      renameSync(temp, this.filePath)
      this.dirty = false
    } catch {
      /* 缓存写失败不影响刷新 */
    }
  }

  get(feedUrl: string): FeedValidators | null {
    const entry = this.load().feeds[feedUrl]
    return entry && (entry.etag || entry.lastModified) ? entry : null
  }

  set(feedUrl: string, validators: { etag: string | null; lastModified: string | null; now: number }): void {
    this.load().feeds[feedUrl] = {
      etag: validators.etag,
      lastModified: validators.lastModified,
      updatedAt: validators.now
    }
    this.dirty = true
    this.save()
  }

  remove(feedUrl: string): void {
    const data = this.load()
    if (!(feedUrl in data.feeds)) return
    delete data.feeds[feedUrl]
    this.dirty = true
    this.save()
  }

  /** 清理（痕迹清理用）：删除全部条目，返回清理数量。 */
  clear(): number {
    const data = this.load()
    const count = Object.keys(data.feeds).length
    data.feeds = {}
    this.dirty = true
    this.save()
    return count
  }
}
