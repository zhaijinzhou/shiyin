import { basename, join, sep } from 'node:path'
import type {
  Episode,
  Podcast,
  StorageDeleteFailure,
  StorageGroup,
  StorageOrphan,
  StorageReport
} from '@shared/contracts'

/**
 * 存储用量明细与按文件清理（REQ-05-007）。
 *
 * 与旧实现（仅累加 `download.bytes`）不同：
 * - 以**磁盘实际存在性/大小**为准，记录与实际不一致时标记「文件缺失」；
 * - 按节目分组，组内列出单集文件（大小/最后播放时间/存在性）；
 * - 扫描下载目录中未被任何下载记录引用的音频文件（孤儿文件）；
 * - 删除逐项报告失败（文件被占用/权限不足），失败项**保留记录**（AC-2）；
 * - 下载目录不可访问时返回空明细并标记 `dirAccessible=false`（异常 B）。
 *
 * 纯函数 + 注入 fs 操作，便于单测（真实 fs 在 IPC 层组装）。
 */

export interface StorageFileStat {
  exists: boolean
  size: number
}

export interface BuildStorageReportInput {
  episodes: Episode[]
  podcasts: Podcast[]
  downloadDir: string
  dirAccessible: boolean
  /** key = 解析后的绝对路径。 */
  stats: Map<string, StorageFileStat>
  /** 下载目录顶层文件（名称/大小），用于孤儿检测。 */
  dirFiles: Array<{ name: string; size: number }>
}

const AUDIO_EXT_RE = /\.(mp3|m4a|aac|ogg|opus|flac|wav|mp4|m4b)$/i

/** 解析下载记录中的路径为绝对路径（相对路径按下载目录拼接）。 */
export function resolveStoredPath(filePath: string, downloadDir: string): string {
  if (!filePath) return ''
  const normalized = filePath.trim()
  if (/^[a-zA-Z]:[\\/]/.test(normalized) || normalized.startsWith('\\\\') || normalized.startsWith('/')) {
    return normalized
  }
  return join(downloadDir, normalized)
}

/** 构建存储报告（纯函数）。 */
export function buildStorageReport(input: BuildStorageReportInput): StorageReport {
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const referenced = new Set<string>()
  const groups = new Map<string, StorageGroup>()
  let files = 0
  let bytes = 0
  let missing = 0
  let missingBytes = 0
  let records = 0

  for (const episode of input.episodes) {
    if (episode.download.state !== 'done') continue
    records += 1
    const filePath = resolveStoredPath(episode.download.filePath ?? '', input.downloadDir)
    const stat = input.stats.get(filePath) ?? { exists: false, size: 0 }
    const exists = input.dirAccessible && stat.exists
    const size = exists ? stat.size : 0
    referenced.add(basename(filePath).toLowerCase())
    const podcastTitle = podcastById.get(episode.podcastId)?.title ?? '来源不可用'
    const group = groups.get(episode.podcastId) ?? {
      podcastId: episode.podcastId,
      title: podcastTitle,
      count: 0,
      bytes: 0,
      missing: 0,
      entries: []
    }
    const lastUsedAt = episode.progress?.lastPlayedAt ?? episode.pubDate
    group.entries.push({
      episodeId: episode.id,
      podcastId: episode.podcastId,
      episodeTitle: episode.title,
      filePath: basename(filePath) || '—',
      bytes: exists ? size : Math.max(0, episode.download.bytes),
      exists,
      lastUsedAt
    })
    group.count += 1
    if (exists) {
      group.bytes += size
      bytes += size
      files += 1
    } else {
      group.missing += 1
      missing += 1
      missingBytes += Math.max(0, episode.download.bytes)
    }
    groups.set(episode.podcastId, group)
  }

  const orphans: StorageOrphan[] = []
  if (input.dirAccessible) {
    for (const file of input.dirFiles) {
      if (!AUDIO_EXT_RE.test(file.name)) continue
      if (referenced.has(file.name.toLowerCase())) continue
      orphans.push({ fileName: file.name, bytes: file.size })
    }
  }

  const sortedGroups = [...groups.values()]
    .map((group) => ({
      ...group,
      entries: group.entries.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    }))
    // 固定中文排序规则，避免同一组数据在 en-US runner 与 zh-CN 桌面上呈现不同顺序。
    .sort((a, b) => b.bytes - a.bytes || a.title.localeCompare(b.title, 'zh-CN'))

  return {
    downloadDir: input.downloadDir,
    dirAccessible: input.dirAccessible,
    groups: sortedGroups,
    orphans: orphans.sort((a, b) => b.bytes - a.bytes),
    totals: {
      records,
      files,
      bytes,
      missing,
      missingBytes,
      orphanFiles: orphans.length,
      orphanBytes: orphans.reduce((sum, orphan) => sum + orphan.bytes, 0)
    }
  }
}

export type DeleteFileResult = StorageDeleteFailure

/**
 * 逐项删除「已下载」文件并清理记录（AC-2）：
 * - 文件不存在 → 清理记录并标记 missing（不视为失败）；
 * - 删除抛错（占用/权限）→ 保留记录并返回失败原因，不谎报成功；
 * - 路径不在下载目录内 → 拒绝删除并报告。
 */
export function deleteStorageFiles(input: {
  episodes: Episode[]
  downloadDir: string
  unlink: (path: string) => void
  clearRecord: (episodeId: string) => void
}): { deleted: DeleteFileResult[]; failed: DeleteFileResult[]; missing: DeleteFileResult[] } {
  const deleted: DeleteFileResult[] = []
  const failed: DeleteFileResult[] = []
  const missing: DeleteFileResult[] = []
  const dirPrefix = input.downloadDir.endsWith(sep) ? input.downloadDir : `${input.downloadDir}${sep}`
  for (const episode of input.episodes) {
    if (episode.download.state !== 'done') continue
    const filePath = resolveStoredPath(episode.download.filePath ?? '', input.downloadDir)
    if (!filePath) {
      input.clearRecord(episode.id)
      const result = { episodeId: episode.id, ok: true, missing: true }
      missing.push(result)
      continue
    }
    if (!filePath.startsWith(dirPrefix) && filePath !== input.downloadDir) {
      failed.push({ episodeId: episode.id, ok: false, error: '文件不在下载目录内，已拒绝删除' })
      continue
    }
    try {
      input.unlink(filePath)
      input.clearRecord(episode.id)
      deleted.push({ episodeId: episode.id, ok: true })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        input.clearRecord(episode.id)
        missing.push({ episodeId: episode.id, ok: true, missing: true })
      } else {
        failed.push({
          episodeId: episode.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }
  return { deleted, failed, missing }
}
