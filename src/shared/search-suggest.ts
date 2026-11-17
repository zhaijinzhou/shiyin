import { PODCAST_GENRES } from './genres'

/**
 * 搜索容错与联想（REQ-01-009）。
 *
 * 纯函数：给定输入、近期搜索、本地库节目名与分类，产出联想项：
 * - `recent`：近期搜索（前缀/包含匹配，最近优先）；
 * - `library`：本地订阅库节目名（前缀/包含匹配）；
 * - `category`：分类关键词（输入为空或匹配时）；
 * - `correction`：拼写容错建议（编辑距离 ≤ 阈值时返回「你是不是想搜」）。
 *
 * 联想完全在本地计算（无网络请求），因此不会阻塞手动提交搜索；
 * 真正搜索由调用方在用户提交时发起。
 */

export type SuggestionKind = 'recent' | 'library' | 'category' | 'correction'

export interface SearchSuggestion {
  query: string
  kind: SuggestionKind
  /** 匹配到的展示文本（例如库内节目名）。 */
  label: string
}

export interface SuggestInput {
  input: string
  recentSearches: string[]
  libraryTitles: string[]
  categories?: string[]
  limit?: number
}

export interface SuggestResult {
  items: SearchSuggestion[]
  /** 拼写容错建议（用于「你是不是想搜」）；无则为空。 */
  correction: string | null
}

/** Levenshtein 编辑距离（用于拼写容错；输入为已归一化的小写字符串）。 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
    }
    previous = current
  }
  return previous[b.length]
}

/** 允许的编辑距离：短词只允许 1 个错误，长词随长度放宽（最多 3）。 */
export function allowedDistance(length: number): number {
  if (length <= 2) return 0
  if (length <= 4) return 1
  if (length <= 8) return 2
  return 3
}

function normalize(value: string): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function hasPrefix(value: string, input: string): boolean {
  return value.startsWith(input)
}

function hasContains(value: string, input: string): boolean {
  return value.includes(input)
}

/**
 * 生成联想列表；去重（同 query 只保留优先级更高者），最多 `limit` 项。
 */
export function suggestSearch(input: SuggestInput): SuggestResult {
  const limit = Math.max(1, input.limit ?? 8)
  const rawInput = (input.input ?? '').trim()
  const normalized = normalize(rawInput)
  const categories =
    input.categories ?? PODCAST_GENRES.flatMap((genre) => [genre.zh, genre.en]).filter(Boolean)
  const seen = new Set<string>()
  const items: SearchSuggestion[] = []

  const push = (query: string, kind: SuggestionKind, label = query): void => {
    const key = normalize(query)
    if (!key || seen.has(key)) return
    if (query.trim() === rawInput.trim() && kind !== 'library') return
    seen.add(key)
    items.push({ query: query.trim(), kind, label })
  }

  if (!normalized) {
    // 空输入：近期搜索 + 分类（提供可点击起点）
    for (const recent of input.recentSearches) push(recent, 'recent')
    for (const category of categories.slice(0, limit)) push(category, 'category')
    return { items: items.slice(0, limit), correction: null }
  }

  // 1) 近期搜索：前缀优先，其次包含
  const recentPrefix = input.recentSearches.filter((recent) => hasPrefix(normalize(recent), normalized))
  const recentContains = input.recentSearches.filter((recent) => {
    const value = normalize(recent)
    return !hasPrefix(value, normalized) && hasContains(value, normalized)
  })
  for (const recent of [...recentPrefix, ...recentContains]) push(recent, 'recent')

  // 2) 本地库节目：前缀 → 包含 → 拼写容错
  const titles = input.libraryTitles.filter(Boolean)
  const prefixMatches = titles.filter((title) => hasPrefix(normalize(title), normalized))
  const containsMatches = titles.filter((title) => {
    const value = normalize(title)
    return !hasPrefix(value, normalized) && hasContains(value, normalized)
  })
  for (const title of [...prefixMatches, ...containsMatches]) push(title, 'library', title)

  // 3) 分类关键词
  const categoryMatches = categories.filter((category) => hasContains(normalize(category), normalized))
  for (const category of categoryMatches.slice(0, 2)) push(category, 'category')

  // 4) 拼写容错：与库内/分类词比较，取编辑距离最小且在阈值内的候选
  let correction: string | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  const threshold = allowedDistance(normalized.length)
  if (threshold > 0) {
    const candidates = [...titles, ...categories]
    for (const candidate of candidates) {
      const value = normalize(candidate)
      if (!value || value === normalized) continue
      const distance = editDistance(normalized, value)
      if (distance <= threshold && distance < bestDistance) {
        bestDistance = distance
        correction = candidate
      }
    }
    if (correction) push(correction, 'correction')
  }

  return { items: items.slice(0, limit), correction: correction && normalize(correction) !== normalized ? correction : null }
}
