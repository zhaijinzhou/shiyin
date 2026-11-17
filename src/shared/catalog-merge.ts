import type { CatalogPodcast } from './contracts'

/**
 * 多目录聚合（REQ-01-002）。
 *
 * 纯函数：把多个目录的检索结果按优先级合并、去重，并记录每个条目命中的来源。
 * - 去重键优先 feedUrl（同一 feed 视为同一节目），其次 itunesId；
 * - 保留首次出现的位置（来源优先级由调用方决定），合并来源列表；
 * - 单个目录失败不影响其它目录：失败目录由调用方通过 `failedSources` 传入。
 */
export interface CatalogGroup {
  /** 机器可读来源标识，如 'itunes-cn' / 'itunes-us'。 */
  source: string
  items: CatalogPodcast[]
}

export interface MergedCatalogResult {
  items: CatalogPodcast[]
  /** 本次实际返回结果的来源（按输入顺序）。 */
  sources: string[]
}

export function catalogDedupeKey(item: CatalogPodcast): string {
  const feed = (item.feedUrl ?? '').trim().toLowerCase()
  if (feed) return `feed:${feed}`
  if (item.itunesId) return `itunes:${item.itunesId}`
  return `title:${(item.title ?? '').trim().toLowerCase()}|${(item.author ?? '').trim().toLowerCase()}`
}

/** 合并多目录结果（去重 + 来源标注 + 顺序稳定）。 */
export function mergeCatalogResults(groups: CatalogGroup[], limit = 60): MergedCatalogResult {
  const output: CatalogPodcast[] = []
  const indexByKey = new Map<string, number>()
  const sources: string[] = []
  for (const group of groups) {
    if (group.items.length > 0) sources.push(group.source)
    for (const item of group.items) {
      const key = catalogDedupeKey(item)
      const existing = indexByKey.get(key)
      if (existing === undefined) {
        indexByKey.set(key, output.length)
        output.push({ ...item, sources: [group.source] })
      } else {
        const merged = output[existing]
        const mergedSources = merged.sources ?? []
        if (!mergedSources.includes(group.source)) mergedSources.push(group.source)
        output[existing] = { ...merged, sources: mergedSources }
      }
      if (output.length >= limit) break
    }
    if (output.length >= limit) break
  }
  return { items: output.slice(0, limit), sources }
}
