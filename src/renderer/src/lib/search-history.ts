/**
 * 近期搜索历史（REQ-01-009 联想数据来源）。
 * 使用 localStorage 持久化；读写失败（隐私模式/配额）时静默降级，不影响搜索。
 */
const STORAGE_KEY = 'shiyin.recent-searches'
const MAX_RECENT = 10

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** 浏览器 localStorage（Electron 渲染进程）；不可用时返回 null（测试/Node 环境）。 */
function defaultStorage(): StorageLike | null {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage
    return storage ?? null
  } catch {
    return null
  }
}

export function loadRecentSearches(storage?: StorageLike | null): string[] {
  const target = storage ?? defaultStorage()
  if (!target) return []
  try {
    const raw = target.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

/** 追加搜索词：去重（大小写不敏感）、最近优先、最多 10 条。 */
export function pushRecentSearch(current: string[], query: string): string[] {
  const value = (query ?? '').replace(/\s+/g, ' ').trim()
  if (!value || value.length > 100) return current.slice(0, MAX_RECENT)
  const key = value.toLowerCase()
  const next = [value, ...current.filter((item) => item.toLowerCase() !== key)]
  return next.slice(0, MAX_RECENT)
}

export function saveRecentSearches(list: string[], storage?: StorageLike | null): void {
  const target = storage ?? defaultStorage()
  if (!target) return
  try {
    target.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_RECENT)))
  } catch {
    /* 存储不可用时静默降级 */
  }
}

export function clearRecentSearches(storage?: StorageLike | null): void {
  const target = storage ?? defaultStorage()
  if (!target) return
  try {
    target.setItem(STORAGE_KEY, '[]')
  } catch {
    /* ignore */
  }
}
