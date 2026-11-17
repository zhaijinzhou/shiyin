import type { Settings } from '@shared/contracts'

/**
 * 下载保留策略求值（REQ-05-006）。
 *
 * 纯函数：给出「已下载单集候选 + 策略」，返回需要删除文件的单集 ID。
 * 两条规则可同时启用：
 * 1. 每节目保留最近 N 个已下载单集（按发布时间倒序，超出部分删除）；
 * 2. 下载目录总占用上限（超过时从「最久没听、发布时间最旧」开始删）。
 *
 * 保护规则：正在播放的单集、以及调用方显式保护的单集永不删除。
 */
export interface RetentionCandidate {
  episodeId: string
  podcastId: string
  pubDate: number
  downloadedBytes: number
  /** 最后一次播放时间；从未播放为 0。 */
  lastPlayedAt: number
}

export interface RetentionOptions {
  candidates: RetentionCandidate[]
  /** 不删除的单集（如正在播放）。 */
  protectedIds?: string[]
  /** 每节目保留最近 N 个，0 = 不限制。 */
  keepLatestPerPodcast: number
  /** 总占用上限（字节），0 = 不限制。 */
  maxTotalBytes: number
}

export function selectRetentionEvictions(options: RetentionOptions): string[] {
  const protectedIds = new Set(options.protectedIds ?? [])
  const toEvict = new Set<string>()
  const keep = options.keepLatestPerPodcast > 0 ? options.keepLatestPerPodcast : 0

  if (keep > 0) {
    const byPodcast = new Map<string, RetentionCandidate[]>()
    for (const candidate of options.candidates) {
      if (protectedIds.has(candidate.episodeId)) continue
      const list = byPodcast.get(candidate.podcastId) ?? []
      list.push(candidate)
      byPodcast.set(candidate.podcastId, list)
    }
    for (const list of byPodcast.values()) {
      list.sort((a, b) => b.pubDate - a.pubDate)
      for (const candidate of list.slice(keep)) toEvict.add(candidate.episodeId)
    }
  }

  if (options.maxTotalBytes > 0) {
    const remaining = options.candidates.filter((candidate) => !toEvict.has(candidate.episodeId))
    let total = remaining.reduce((sum, candidate) => sum + Math.max(0, candidate.downloadedBytes), 0)
    // 删除顺序：最久没听优先；同样没听过/同样时间则发布时间最旧优先
    const evictionOrder = [...remaining]
      .filter((candidate) => !protectedIds.has(candidate.episodeId))
      .sort((a, b) => {
        if (a.lastPlayedAt !== b.lastPlayedAt) return a.lastPlayedAt - b.lastPlayedAt
        return a.pubDate - b.pubDate
      })
    for (const candidate of evictionOrder) {
      if (total <= options.maxTotalBytes) break
      toEvict.add(candidate.episodeId)
      total -= Math.max(0, candidate.downloadedBytes)
    }
  }

  // 保护集合最终生效（例如正在播放的即使超限也不删）
  for (const id of protectedIds) toEvict.delete(id)
  return [...toEvict]
}

/** 从设置推导保留参数（0/负数视为不限制）。 */
export function retentionFromSettings(settings: Pick<Settings, 'keepLatestDownloads' | 'maxDownloadStorageMB'>): {
  keepLatestPerPodcast: number
  maxTotalBytes: number
} {
  return {
    keepLatestPerPodcast: Math.max(0, Math.round(settings.keepLatestDownloads || 0)),
    maxTotalBytes: Math.max(0, Math.round((settings.maxDownloadStorageMB || 0) * 1024 * 1024))
  }
}
