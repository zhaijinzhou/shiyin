/**
 * 按嘉宾/人名搜节目（REQ-01-006）——目录单集结果聚合纯函数。
 *
 * iTunes Podcast 目录本身不提供「嘉宾」字段，但单集索引（entity=podcastEpisode）
 * 的标题/简介里通常会出现嘉宾或主播姓名。策略：
 * - 用目录单集搜索结果作为候选；
 * - 仅保留「关键词 token 出现在单集标题/简介/作者」的结果（防止目录松匹配）；
 * - 按所属节目（collectionId）聚合，返回匹配单集数、最新日期与简介片段；
 * - 节目信息（feedUrl/封面）由调用方按 collectionId 走 catalog.lookup 获取。
 */
export interface CatalogEpisodeRaw {
  collectionId?: number | string
  collectionName?: string
  trackName?: string
  artistName?: string
  releaseDate?: string
  description?: string
  artworkUrl100?: string
}

export interface CatalogPersonHit {
  podcastItunesId: string
  podcastTitle: string
  artistName: string
  matchedEpisodes: number
  latestReleaseDate: number
  episodeTitle: string
  snippet: string
  artworkUrl: string
}

export interface CatalogPeopleResult {
  term: string
  hits: CatalogPersonHit[]
  total: number
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

function tokensOf(term: string): string[] {
  return normalize(term)
    .split(' ')
    .map((token) => token.trim())
    .filter(Boolean)
}

function parseTime(value: string | undefined): number {
  if (!value) return 0
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

function snippetOf(text: string, tokens: string[], radius = 70): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const lower = flat.toLowerCase()
  let first = -1
  for (const token of tokens) {
    const index = lower.indexOf(token)
    if (index !== -1 && (first === -1 || index < first)) first = index
  }
  if (first === -1) return flat.slice(0, radius * 2)
  const start = Math.max(0, first - radius)
  const end = Math.min(flat.length, first + radius)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

/**
 * 把目录单集结果聚合为「按人名/关键词匹配的节目」列表。
 * - 关键词全部命中才算匹配（AND）；
 * - 同一 collectionId 聚合，按匹配单集数降序、再按最新日期降序；
 * - 缺少 collectionId/标题的结果丢弃（无法订阅/展示）。
 */
export function buildCatalogPeople(input: {
  term: string
  results: CatalogEpisodeRaw[]
  limit?: number
}): CatalogPeopleResult {
  const tokens = tokensOf(input.term)
  const limit = Math.max(1, Math.min(30, input.limit ?? 12))
  if (tokens.length === 0) return { term: input.term, hits: [], total: 0 }
  const grouped = new Map<
    string,
    {
      podcastTitle: string
      artistName: string
      matchedEpisodes: number
      latestReleaseDate: number
      episodeTitle: string
      snippet: string
      artworkUrl: string
    }
  >()
  for (const result of input.results) {
    const collectionId = result.collectionId === undefined ? '' : String(result.collectionId)
    const episodeTitle = (result.trackName ?? '').trim()
    const podcastTitle = (result.collectionName ?? '').trim()
    if (!collectionId || !episodeTitle || !podcastTitle) continue
    const description = result.description ?? ''
    const haystack = normalize([episodeTitle, description, result.artistName ?? '', podcastTitle].join(' '))
    if (!tokens.every((token) => haystack.includes(token))) continue
    const existing = grouped.get(collectionId)
    const releaseDate = parseTime(result.releaseDate)
    if (!existing) {
      grouped.set(collectionId, {
        podcastTitle,
        artistName: result.artistName ?? '',
        matchedEpisodes: 1,
        latestReleaseDate: releaseDate,
        episodeTitle,
        snippet: snippetOf(description || episodeTitle, tokens),
        artworkUrl: result.artworkUrl100 ?? ''
      })
    } else {
      existing.matchedEpisodes += 1
      if (releaseDate > existing.latestReleaseDate) {
        existing.latestReleaseDate = releaseDate
        existing.episodeTitle = episodeTitle
        existing.snippet = snippetOf(description || episodeTitle, tokens)
      }
    }
  }
  const hits = [...grouped.entries()]
    .map(([podcastItunesId, value]) => ({ podcastItunesId, ...value }))
    .sort((a, b) => b.matchedEpisodes - a.matchedEpisodes || b.latestReleaseDate - a.latestReleaseDate)
  return { term: input.term, hits: hits.slice(0, limit), total: hits.length }
}
