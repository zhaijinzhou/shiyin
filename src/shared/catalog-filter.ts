import type { CatalogPodcast } from './contracts'

/**
 * 目录结果本地筛选（REQ-01-004）。
 *
 * 约束（目录数据实际字段）：
 * - 地区：iTunes 返回 `country`（如 CHN/USA），可过滤；
 * - 语言：iTunes podcast 实体**不返回**语言字段 → 该条件对目录结果恒为「未知」，
 *   按异常流程 B：未标注语言的条目**不参与该条件过滤**（不会被静默丢弃）；
 * - 时长：时长是单集级字段，节目级目录结果没有单集时长 → 同样按「未知」处理，
 *   不把节目总时长当单集时长（异常流程 D）。
 *
 * 因此本模块是「安全过滤」：只对确实拥有该字段的条目做过滤，
 * 未知条目一律保留并计入 untouched；UI 会说明「已按本地条件过滤」。
 */
export type RegionFilter = 'cn' | 'us' | 'other' | 'unknown'

export interface CatalogFilters {
  /** 地区多选；空数组=不过滤。 */
  regions: RegionFilter[]
  /** 语言选择（当前目录数据无语言字段，故实际不生效；保留以复用组件）。 */
  languages: string[]
  /** 时长区间（目录节目级无单集时长，实际不生效）。 */
  duration: 'any' | 'short' | 'medium' | 'long'
}

export const EMPTY_CATALOG_FILTERS: CatalogFilters = { regions: [], languages: [], duration: 'any' }

export function hasActiveFilters(filters: CatalogFilters): boolean {
  return filters.regions.length > 0 || filters.languages.length > 0 || filters.duration !== 'any'
}

/** 把目录条目的 country 归一化为筛选枚举。 */
export function regionOf(item: CatalogPodcast): RegionFilter {
  const raw = (item.country ?? '').trim().toUpperCase()
  if (!raw) return 'unknown'
  if (raw === 'CN' || raw === 'CHN' || raw === 'CHINA') return 'cn'
  if (raw === 'US' || raw === 'USA' || raw === 'UNITED STATES') return 'us'
  return 'other'
}

export interface CatalogFilterResult {
  items: CatalogPodcast[]
  /** 参与过滤的条目数（拥有可判定字段）。 */
  filtered: number
  /** 因字段缺失而保留的条目数（未知不参与过滤）。 */
  untouched: number
}

export function applyCatalogFilters(items: CatalogPodcast[], filters: CatalogFilters): CatalogFilterResult {
  if (!hasActiveFilters(filters)) return { items, filtered: 0, untouched: 0 }
  let filtered = 0
  let untouched = 0
  const output = items.filter((item) => {
    if (filters.regions.length > 0) {
      const region = regionOf(item)
      if (region === 'unknown') {
        untouched += 1
        return true
      }
      filtered += 1
      return filters.regions.includes(region)
    }
    untouched += 1
    return true
  })
  return { items: output, filtered, untouched }
}

/** 筛选说明文案（UI 显示用，纯数据）。 */
export function describeCatalogFilters(filters: CatalogFilters): string[] {
  const notes: string[] = []
  if (filters.regions.length > 0) notes.push('地区')
  if (filters.languages.length > 0) notes.push('语言（目录未提供，未知条目保留）')
  if (filters.duration !== 'any') notes.push('时长（节目级无单集时长，未知条目保留）')
  return notes
}
