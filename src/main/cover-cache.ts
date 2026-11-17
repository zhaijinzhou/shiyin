import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { assertHttpUrl } from './lib/http'

/**
 * 封面缓存（REQ-05-011 / KI-025）。
 *
 * - 把远程封面下载到 `<userData>/data/covers/<sha1>.<ext>`，渲染进程通过
 *   `shiyin-media://cover/<文件名>` 读取 → 再次打开（含离线）不再依赖网络；
 * - 只接受 image/*（jpeg/png/webp/gif）、单张 ≤5MB；
 * - 目录总量超过上限（默认 200MB）时按修改时间从旧到新淘汰；
 * - 属于可重建缓存：痕迹清理可整体删除。
 */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_CACHE_BYTES = 200 * 1024 * 1024
const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
}

export interface CoverCacheStats {
  count: number
  bytes: number
}

export class CoverCache {
  readonly dir: string
  private readonly maxBytes: number

  constructor(dir: string, options: { maxBytes?: number } = {}) {
    this.dir = dir
    this.maxBytes = options.maxBytes ?? MAX_CACHE_BYTES
    mkdirSync(dir, { recursive: true })
  }

  /** 缓存文件的协议 URL（渲染进程 <img> 可直接使用）。 */
  protocolUrl(fileName: string): string {
    return `shiyin-media://cover/${encodeURIComponent(fileName)}`
  }

  private keyFor(url: string): string {
    return createHash('sha1').update(url).digest('hex')
  }

  private findExisting(url: string): string | null {
    const key = this.keyFor(url)
    try {
      for (const name of readdirSync(this.dir)) {
        if (name.startsWith(key)) return join(this.dir, name)
      }
    } catch {
      /* ignore */
    }
    return null
  }

  /** 解析封面：缓存命中则返回本地协议 URL；否则下载并缓存（失败返回 null，调用方回退原 URL）。 */
  async resolve(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
    let target: URL
    try {
      target = assertHttpUrl(url)
    } catch {
      return null
    }
    const existing = this.findExisting(target.toString())
    if (existing) return this.protocolUrl(basename(existing))

    try {
      const response = await fetchImpl(target, { redirect: 'follow', headers: { accept: 'image/*' } })
      if (!response.ok) return null
      const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const ext = EXT_BY_CONTENT_TYPE[contentType]
      if (!ext) return null
      const declared = Number(response.headers.get('content-length') ?? '0')
      if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) return null
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return null
      const fileName = `${this.keyFor(target.toString())}${ext}`
      const finalPath = join(this.dir, fileName)
      const tempPath = `${finalPath}.tmp`
      writeFileSync(tempPath, buffer)
      renameSync(tempPath, finalPath)
      this.evict()
      return this.protocolUrl(fileName)
    } catch {
      return null
    }
  }

  scan(): CoverCacheStats {
    let count = 0
    let bytes = 0
    try {
      for (const name of readdirSync(this.dir)) {
        const path = join(this.dir, name)
        try {
          const stat = statSync(path)
          if (!stat.isFile()) continue
          count += 1
          bytes += stat.size
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return { count, bytes }
  }

  /** 删除全部封面缓存，返回删除统计。 */
  clear(): CoverCacheStats {
    const removed: CoverCacheStats = { count: 0, bytes: 0 }
    try {
      for (const name of readdirSync(this.dir)) {
        const path = join(this.dir, name)
        try {
          const stat = statSync(path)
          if (!stat.isFile()) continue
          unlinkSync(path)
          removed.count += 1
          removed.bytes += stat.size
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return removed
  }

  /** 超限时按修改时间从旧到新淘汰，直到低于上限。 */
  evict(): number {
    const files: Array<{ path: string; size: number; mtime: number }> = []
    try {
      for (const name of readdirSync(this.dir)) {
        const path = join(this.dir, name)
        try {
          const stat = statSync(path)
          if (!stat.isFile()) continue
          files.push({ path, size: stat.size, mtime: stat.mtimeMs })
        } catch {
          /* ignore */
        }
      }
    } catch {
      return 0
    }
    let total = files.reduce((sum, file) => sum + file.size, 0)
    if (total <= this.maxBytes) return 0
    files.sort((a, b) => a.mtime - b.mtime)
    let removed = 0
    for (const file of files) {
      if (total <= this.maxBytes) break
      try {
        unlinkSync(file.path)
        total -= file.size
        removed += 1
      } catch {
        /* ignore */
      }
    }
    return removed
  }
}

export { MAX_IMAGE_BYTES, MAX_CACHE_BYTES }
