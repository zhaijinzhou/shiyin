import type { Episode, Folder, PlaylistRules, Podcast } from './contracts'

/**
 * 智能播放列表求值（REQ-02-010）。
 *
 * 纯函数：输入「规则 + 当前快照」，输出匹配的单集列表，便于单元测试，
 * 并保证主进程/渲染进程使用同一套语义（规则只存库，实时求值）。
 *
 * 语义约定（写入 docs/11 D-030）：
 * - 所有已设置条件按 AND 组合；数组条件为「命中任一」；空数组/null = 不限制。
 * - 「未听」= `progress.completed !== true`；「已听」= `progress.completed === true`。
 * - 时长上下限对 `durationSec <= 0`（未知时长）的单集视为不匹配。
 * - 分组条件包含子分组；标签比较大小写不敏感。
 * - 只求值订阅库内的节目（已取消订阅的孤儿单集不进入播放列表）。
 */
export interface PlaylistSource {
  episodes: Episode[]
  podcasts: Podcast[]
  folders: Folder[]
  /** 用于「最近 N 天」计算，便于测试注入固定时间。 */
  now?: number
}

const DAY_MS = 24 * 60 * 60 * 1000

export function evaluateSmartPlaylist(rules: PlaylistRules, source: PlaylistSource): Episode[] {
  const now = source.now ?? Date.now()
  const podcastById = new Map(source.podcasts.map((podcast) => [podcast.id, podcast]))
  const folderScope = expandFolderScope(rules.folderIds, source.folders)
  const tags = rules.tags.map((tag) => tag.toLowerCase())

  const matched = source.episodes.filter((episode) => {
    const podcast = podcastById.get(episode.podcastId)
    if (!podcast) return false
    const completed = episode.progress?.completed === true
    if (rules.unplayedOnly && completed) return false
    if (rules.completedOnly && !completed) return false
    if (rules.starredOnly && !episode.starred) return false

    const duration = episode.durationSec
    if (rules.minDurationSec !== null) {
      if (duration <= 0 || duration < rules.minDurationSec) return false
    }
    if (rules.maxDurationSec !== null) {
      if (duration <= 0 || duration > rules.maxDurationSec) return false
    }
    if (rules.publishedWithinDays !== null) {
      if (episode.pubDate <= 0 || episode.pubDate < now - rules.publishedWithinDays * DAY_MS) return false
    }
    if (folderScope) {
      const folderId = podcast.folderId
      if (!folderId || !folderScope.has(folderId)) return false
    }
    if (tags.length > 0) {
      const own = podcast.tags.map((tag) => tag.toLowerCase())
      if (!tags.some((tag) => own.includes(tag))) return false
    }
    if (rules.podcastIds.length > 0 && !rules.podcastIds.includes(podcast.id)) return false
    return true
  })

  matched.sort((a, b) => {
    let delta = 0
    if (rules.sortBy === 'duration') delta = a.durationSec - b.durationSec
    else if (rules.sortBy === 'lastPlayed') {
      delta = (a.progress?.lastPlayedAt ?? 0) - (b.progress?.lastPlayedAt ?? 0)
    } else delta = a.pubDate - b.pubDate
    return rules.sortDesc ? -delta : delta
  })

  return rules.limit !== null ? matched.slice(0, rules.limit) : matched
}

/** 把选中的分组展开为「自身 + 全部子孙」集合；空选择返回 null（不限制）。 */
export function expandFolderScope(folderIds: string[], folders: Folder[]): Set<string> | null {
  if (folderIds.length === 0) return null
  const scope = new Set<string>()
  const childrenByParent = new Map<string | null, Folder[]>()
  for (const folder of folders) {
    const key = folder.parentId ?? null
    const list = childrenByParent.get(key) ?? []
    list.push(folder)
    childrenByParent.set(key, list)
  }
  const walk = (folderId: string): void => {
    if (scope.has(folderId)) return
    scope.add(folderId)
    for (const child of childrenByParent.get(folderId) ?? []) walk(child.id)
  }
  for (const folderId of folderIds) walk(folderId)
  return scope
}
