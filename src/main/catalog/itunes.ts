import type {
  CatalogBrowseQuery,
  CatalogGenreCounts,
  CatalogPeopleQuery,
  CatalogPodcast,
  CatalogSearchQuery,
  CatalogSearchResult
} from '@shared/contracts'
import type { CatalogPeopleResult } from '@shared/catalog-people'
import { PODCAST_GENRES, findGenre } from '@shared/genres'
import { mergeCatalogResults } from '@shared/catalog-merge'
import { buildCatalogPeople } from '@shared/catalog-people'
import { AppError } from '../lib/errors'
import { fetchJson } from '../lib/http'

/**
 * Apple Podcasts / iTunes 公开目录接口（ADR-003）。
 *
 * 选型理由：无需 API Key、无需账号、中国大陆可直连、中文库覆盖好；
 * 风险：非正式 SLA 接口，字段可能变化 → 解析全程防御式，失败抛 AppError('network')。
 *
 * 已知限制（写入 docs/06 已知问题）：
 * - search API 不返回节目简介，因此发现页目录卡片的简介为空；
 * - genreId 过滤对 podcast 实体无效（实测忽略），分类浏览用关键词近似。
 */

const SEARCH_ENDPOINT = 'https://itunes.apple.com/search'
const sourceOf = (country: 'cn' | 'us'): string => `itunes-${country}`
const LOOKUP_ENDPOINT = 'https://itunes.apple.com/lookup'
const CACHE_TTL_MS = 5 * 60 * 1000
const GENRE_COUNT_TTL_MS = 6 * 60 * 60 * 1000
/** iTunes 的 resultCount 只反映「本次返回条数」，因此用 50 条采样并标注「至少」。 */
const GENRE_COUNT_SAMPLE_LIMIT = 50
const DEFAULT_LIMIT = 30
const MAX_LIMIT = 60

interface ItunesPodcastResult {
  wrapperType?: string
  kind?: string
  collectionId?: number
  trackId?: number
  artistName?: string
  collectionName?: string
  trackName?: string
  feedUrl?: string
  artworkUrl600?: string
  artworkUrl100?: string
  artworkUrl60?: string
  releaseDate?: string
  trackCount?: number
  genres?: string[]
  genreIds?: string[]
  primaryGenreName?: string
  collectionExplicitness?: string
  trackExplicitness?: string
  country?: string
  description?: string
  shortDescription?: string
}

interface ItunesResponse {
  resultCount?: number
  results?: ItunesPodcastResult[]
}

interface CacheEntry {
  expiresAt: number
  value: CatalogSearchResult
}

interface GenreCountCacheEntry {
  expiresAt: number
  value: CatalogGenreCounts
}

export class ItunesCatalog {
  private cache = new Map<string, CacheEntry>()
  private genreCountCache = new Map<string, GenreCountCacheEntry>()
  private countCache = new Map<string, { expiresAt: number; total: number }>()
  private readonly now: () => number

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now())
  }

  async search(query: CatalogSearchQuery): Promise<CatalogSearchResult> {
    const term = (query.term ?? '').trim()
    if (!term) return { items: [], usedCountry: query.country === 'us' ? 'us' : 'cn', total: 0 }
    const limit = clampLimit(query.limit)
    const country = query.country ?? 'auto'
    if (country !== 'auto') return this.searchInCountry(term, country, limit)
    // 多目录聚合（REQ-01-002）：并行查询 Apple 中国/美国，去重合并并标注来源；
    // 单个目录失败只记录 failedSources，不影响可用目录（AC：单目录可用仍返回结果）。
    const settled = await Promise.allSettled([
      this.searchInCountry(term, 'cn', limit),
      this.searchInCountry(term, 'us', limit)
    ])
    const groups: Array<{ source: string; items: CatalogPodcast[] }> = []
    const failedSources: string[] = []
    const labels: Array<'cn' | 'us'> = ['cn', 'us']
    settled.forEach((outcome, index) => {
      const label = sourceOf(labels[index])
      if (outcome.status === 'fulfilled') groups.push({ source: label, items: outcome.value.items })
      else failedSources.push(label)
    })
    if (groups.length === 0) throw new AppError('network', '所有目录均不可用')
    const merged = mergeCatalogResults(groups, limit)
    const usedCountry: 'cn' | 'us' = merged.items.some((item) => (item.sources ?? []).includes(sourceOf('cn')))
      ? 'cn'
      : 'us'
    return {
      items: merged.items,
      usedCountry,
      total: merged.items.length,
      sources: merged.sources,
      failedSources
    }
  }

  /**
   * 按嘉宾/人名搜索（REQ-01-006）：目录单集索引（entity=podcastEpisode）匹配后聚合到节目。
   * 国别为 auto 时并行查中/美目录，单目录失败不阻塞。
   */
  async searchPeople(query: CatalogPeopleQuery): Promise<CatalogPeopleResult> {
    const term = (query.term ?? '').trim()
    if (!term) return { term: '', hits: [], total: 0 }
    const countries: Array<'cn' | 'us'> = query.country === 'cn' || query.country === 'us' ? [query.country] : ['cn', 'us']
    const settled = await Promise.allSettled(countries.map((country) => this.fetchEpisodeResults(term, country)))
    const results: ItunesPodcastResult[] = []
    let failed = 0
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') results.push(...outcome.value)
      else failed += 1
    }
    if (failed === countries.length) throw new AppError('network', '所有目录均不可用')
    const mapped = results.map((item) => ({
      collectionId: item.collectionId,
      collectionName: item.collectionName,
      trackName: item.trackName,
      artistName: item.artistName,
      releaseDate: item.releaseDate,
      description: item.description ?? item.shortDescription,
      artworkUrl100: item.artworkUrl100 ?? item.artworkUrl60
    }))
    return buildCatalogPeople({ term, results: mapped, limit: query.limit ?? 12 })
  }

  private async fetchEpisodeResults(term: string, country: 'cn' | 'us'): Promise<ItunesPodcastResult[]> {
    const url = `${SEARCH_ENDPOINT}?term=${encodeURIComponent(term)}&entity=podcastEpisode&media=podcast&limit=50&country=${country}`
    const response = await fetchJson<ItunesResponse>(url)
    return Array.isArray(response.results) ? response.results : []
  }

  /** 分类浏览（REQ-01-003）：用分类关键词在目录里检索并去重合并。 */
  async browse(query: CatalogBrowseQuery): Promise<CatalogSearchResult> {
    const genre = findGenre(query.genreId)
    if (!genre) throw new AppError('invalidUrl', `unknown genre ${query.genreId}`)
    const limit = clampLimit(query.limit)
    const perTerm = Math.max(10, Math.ceil(limit / 3))
    const country = query.country ?? 'auto'
    const zhResult = await this.collect(genre.zhTerms, 'cn', perTerm, limit)
    if (zhResult.items.length >= Math.min(limit, 12) || country === 'cn') {
      return { ...zhResult, usedCountry: 'cn', sources: [sourceOf('cn')] }
    }
    const usResult = await this.collect(genre.enTerms, 'us', perTerm, limit)
    const items = dedupe([...zhResult.items, ...usResult.items]).slice(0, limit)
    const sources: string[] = []
    if (zhResult.items.length > 0) sources.push(sourceOf('cn'))
    if (usResult.items.length > 0) sources.push(sourceOf('us'))
    return {
      items,
      usedCountry: items.length > zhResult.items.length ? 'us' : 'cn',
      total: items.length,
      sources,
      failedSources: []
    }
  }

  async lookup(itunesId: string): Promise<CatalogPodcast | null> {
    const id = (itunesId ?? '').trim()
    if (!/^\d+$/.test(id)) return null
    const url = `${LOOKUP_ENDPOINT}?id=${encodeURIComponent(id)}&entity=podcast&country=cn`
    const data = await fetchJson<ItunesResponse>(url, { timeoutMs: 15_000, retries: 1 })
    const result = (data.results ?? []).find((item) => item.kind === 'podcast' || item.wrapperType === 'track')
    return result ? mapResult(result) : null
  }

  /**
   * 分类节目数量（REQ-01-003）：对每个分类取首个关键词检索 limit=1，读取目录 resultCount。
   * - 结果缓存 6h（分类数量属估算值，不必实时）；
   * - 单个分类失败时该项为 null，不阻塞其它分类（不整页失败）；
   * - 并发限制 4，避免一次性打满目录接口。
   */
  async genreCounts(input: { country: 'cn' | 'us' | 'auto' }): Promise<CatalogGenreCounts> {
    const country = input.country ?? 'auto'
    const cacheKey = country
    const cached = this.genreCountCache.get(cacheKey)
    if (cached && cached.expiresAt > this.now()) return cached.value

    const counts: Record<string, number | null> = {}
    const genres = PODCAST_GENRES
    const targetCountry = country === 'us' ? 'us' : 'cn'

    const fetchCount = async (genre: (typeof genres)[number]): Promise<void> => {
      const terms = targetCountry === 'us' ? genre.enTerms : genre.zhTerms
      const term = terms[0] ?? genre.zh
      try {
        const total = await this.fetchDeclaredTotal(term, targetCountry)
        if (country === 'auto' && total === 0) {
          const fallbackTerms = genre.enTerms
          counts[genre.id] = await this.fetchDeclaredTotal(fallbackTerms[0] ?? genre.en, 'us')
        } else {
          counts[genre.id] = total
        }
      } catch {
        counts[genre.id] = null
      }
    }

    let cursor = 0
    const workers = Array.from({ length: Math.min(4, genres.length) }, async () => {
      while (cursor < genres.length) {
        const genre = genres[cursor]
        cursor += 1
        await fetchCount(genre)
      }
    })
    await Promise.all(workers)

    const value: CatalogGenreCounts = { counts, usedCountry: targetCountry, sampleLimit: GENRE_COUNT_SAMPLE_LIMIT }
    this.genreCountCache.set(cacheKey, { expiresAt: this.now() + GENRE_COUNT_TTL_MS, value })
    return value
  }

  /** 供订阅流程使用：把 iTunes ID 解析成 feed 地址。 */
  async resolveFeedUrl(itunesId: string): Promise<string> {
    const podcast = await this.lookup(itunesId)
    if (!podcast) throw new AppError('network', `iTunes lookup failed for ${itunesId}`)
    if (!podcast.feedUrl) throw new AppError('invalidFeed', 'iTunes 结果没有 feed 地址')
    return podcast.feedUrl
  }

  /**
   * 只取目录声明的 resultCount（分类数量展示用，REQ-01-003）；
   * 与 searchInCountry 的 total 不同：后者是实际返回条目数。
   */
  private async fetchDeclaredTotal(term: string, country: 'cn' | 'us'): Promise<number> {
    const cacheKey = `${country}:${term.toLowerCase()}`
    const cached = this.countCache.get(cacheKey)
    if (cached && cached.expiresAt > this.now()) return cached.total
    const params = new URLSearchParams({
      term,
      media: 'podcast',
      entity: 'podcast',
      limit: String(GENRE_COUNT_SAMPLE_LIMIT),
      country
    })
    const data = await fetchJson<ItunesResponse>(`${SEARCH_ENDPOINT}?${params.toString()}`, {
      timeoutMs: 15_000,
      retries: 1
    })
    const total = Math.max(0, Math.round(Number(data.resultCount ?? (data.results ?? []).length)))
    this.countCache.set(cacheKey, { expiresAt: this.now() + GENRE_COUNT_TTL_MS, total })
    return total
  }

  private async searchInCountry(term: string, country: 'cn' | 'us', limit: number): Promise<CatalogSearchResult> {
    const cacheKey = `${country}:${term.toLowerCase()}:${limit}`
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > this.now()) return cached.value

    const params = new URLSearchParams({
      term,
      media: 'podcast',
      entity: 'podcast',
      limit: String(limit),
      country
    })
    const data = await fetchJson<ItunesResponse>(`${SEARCH_ENDPOINT}?${params.toString()}`, {
      timeoutMs: 15_000,
      retries: 1
    })
    const source = sourceOf(country)
    const items = dedupe((data.results ?? []).map(mapResult)).slice(0, limit).map((item) => ({
      ...item,
      sources: [source]
    }))
    const value: CatalogSearchResult = {
      items,
      usedCountry: country,
      total: items.length,
      sources: [source],
      failedSources: []
    }
    this.cache.set(cacheKey, { expiresAt: this.now() + CACHE_TTL_MS, value })
    return value
  }

  private async collect(
    terms: string[],
    country: 'cn' | 'us',
    perTerm: number,
    limit: number
  ): Promise<CatalogSearchResult> {
    const items: CatalogPodcast[] = []
    for (const term of terms) {
      if (items.length >= limit) break
      try {
        const result = await this.searchInCountry(term, country, perTerm)
        items.push(...result.items)
      } catch {
        // 单个关键词失败不阻塞分类浏览
        continue
      }
    }
    const merged = dedupe(items).slice(0, limit)
    return { items: merged, usedCountry: country, total: merged.length }
  }

  clearCache(): void {
    this.cache.clear()
  }
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.max(1, Math.min(MAX_LIMIT, Math.round(limit)))
}

function dedupe(items: CatalogPodcast[]): CatalogPodcast[] {
  const seen = new Set<string>()
  const output: CatalogPodcast[] = []
  for (const item of items) {
    const key = item.itunesId || item.feedUrl
    if (!key || seen.has(key)) continue
    seen.add(key)
    output.push(item)
  }
  return output
}

/** 把 iTunes 原始结果映射为目录条目；缺 feed 地址的结果不可订阅，直接丢弃。 */
export function mapResult(result: ItunesPodcastResult): CatalogPodcast {
  const itunesId = String(result.collectionId ?? result.trackId ?? '')
  return {
    itunesId,
    title: (result.collectionName ?? result.trackName ?? '').trim() || 'Untitled podcast',
    author: (result.artistName ?? '').trim(),
    description: '',
    feedUrl: (result.feedUrl ?? '').trim(),
    imageUrl: result.artworkUrl600 ?? result.artworkUrl100 ?? result.artworkUrl60 ?? '',
    genres: Array.isArray(result.genres) ? result.genres.filter(Boolean) : result.primaryGenreName ? [result.primaryGenreName] : [],
    genreIds: Array.isArray(result.genreIds) ? result.genreIds : [],
    trackCount: Number.isFinite(result.trackCount) ? Number(result.trackCount) : 0,
    lastReleaseAt: result.releaseDate ? Date.parse(result.releaseDate) || 0 : 0,
    explicit:
      result.collectionExplicitness === 'explicit' || result.trackExplicitness === 'explicit',
    country: result.country ?? ''
  }
}
