import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * 下载文件清单（REQ-12-004 痕迹清理的基础设施）。
 *
 * 记录「由本应用创建」的下载文件 → 用于安全清理孤儿文件：
 * 只删除清单里登记过、但已不在任何单集引用路径上的文件，绝不扫描删除下载目录中
 * 用户自己的文件（下载目录可能被用户改成任意路径）。
 *
 * 存放在 `<userData>/data/download-manifest.json`，属于可重建数据，不参与 schema 版本。
 */
export interface ManifestEntry {
  filePath: string
  episodeId: string
  bytes: number
  downloadedAt: number
}

function normalizePath(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase()
}

export class DownloadManifest {
  private readonly manifestPath: string
  private entries: ManifestEntry[] | null = null
  private dirty = false

  constructor(manifestPath: string) {
    this.manifestPath = manifestPath
  }

  private load(): ManifestEntry[] {
    if (this.entries) return this.entries
    if (!existsSync(this.manifestPath)) {
      this.entries = []
      return this.entries
    }
    try {
      const data = JSON.parse(readFileSync(this.manifestPath, 'utf8')) as unknown
      this.entries = Array.isArray(data)
        ? (data as ManifestEntry[]).filter(
            (entry) => typeof entry?.filePath === 'string' && typeof entry?.episodeId === 'string'
          )
        : []
    } catch {
      this.entries = []
    }
    return this.entries
  }

  private save(): void {
    if (!this.dirty) return
    try {
      mkdirSync(dirname(this.manifestPath), { recursive: true })
      writeFileSync(this.manifestPath, JSON.stringify(this.load()), 'utf8')
      this.dirty = false
    } catch (error) {
      console.error('[manifest] 写入下载清单失败', error)
    }
  }

  all(): ManifestEntry[] {
    return [...this.load()]
  }

  record(entry: ManifestEntry): void {
    const list = this.load()
    const key = normalizePath(entry.filePath)
    const existing = list.find((item) => normalizePath(item.filePath) === key)
    if (existing) {
      existing.episodeId = entry.episodeId
      existing.bytes = entry.bytes
      existing.downloadedAt = entry.downloadedAt
    } else {
      list.push(entry)
    }
    this.dirty = true
    this.save()
  }

  removeByEpisode(episodeId: string): void {
    const list = this.load()
    const next = list.filter((entry) => entry.episodeId !== episodeId)
    if (next.length !== list.length) {
      this.entries = next
      this.dirty = true
      this.save()
    }
  }

  /** 删除清单中文件已不存在的记录（启动时对账）。 */
  pruneMissing(isFile: (path: string) => boolean = existsSync): number {
    const list = this.load()
    const next = list.filter((entry) => isFile(entry.filePath))
    if (next.length !== list.length) {
      this.entries = next
      this.dirty = true
      this.save()
    }
    return list.length - next.length
  }

  /** 孤儿文件：清单登记过，但单集已不存在或已不再引用该路径。 */
  orphans(episodeFilePathById: Map<string, string | null>): ManifestEntry[] {
    const output: ManifestEntry[] = []
    for (const entry of this.load()) {
      const referenced = episodeFilePathById.get(entry.episodeId)
      if (!referenced || normalizePath(referenced) !== normalizePath(entry.filePath)) output.push(entry)
    }
    return output
  }

  forget(filePath: string): void {
    const list = this.load()
    const next = list.filter((entry) => normalizePath(entry.filePath) !== normalizePath(filePath))
    if (next.length !== list.length) {
      this.entries = next
      this.dirty = true
      this.save()
    }
  }

  saveNow(): void {
    this.save()
  }
}
