import type { Episode, Note, Podcast, SearchHit, SearchHitKind, SearchResponse } from './contracts'
import type { TranscriptCue } from './transcript'

/**
 * 全文搜索（REQ-06-005）——纯函数检索层。
 *
 * 范围：订阅库内的节目（标题/作者/简介）、单集（标题/简介）、笔记（正文/引用/标签）、
 * 以及**本地字幕缓存**（逐字稿 cues，含时间戳）。不联网、不建外部索引：对内存数据做
 * 大小写不敏感的子串匹配；多关键词按 AND。
 *
 * 排序：标题命中 > 副标题/节目名 > 正文；同一命中多次按出现次数加权。
 * 结果带 snippet（±60 字符）与来源 id，UI 可跳转到单集/笔记/字幕时间点。
 */
export interface TranscriptSearchDoc {
  episodeId: string
  episodeTitle: string
  podcastTitle: string
  cues: TranscriptCue[]
}

export interface SearchInput {
  query: string
  episodes: Episode[]
  podcasts: Podcast[]
  notes: Note[]
  transcripts: TranscriptSearchDoc[]
  /** 每类最多返回多少条；默认 20。 */
  limitPerKind?: number
}

export interface SearchBuildResult {
  hits: SearchHit[]
  counts: Record<SearchHitKind, number>
  truncated: boolean
}

/** 归一化：去首尾空白、连续空白折叠、小写（中文不受影响）。 */
export function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 拆关键词：按空白分割；空查询返回空数组。 */
export function tokenizeQuery(query: string): string[] {
  return normalizeText(query)
    .split(' ')
    .map((token) => token.trim())
    .filter(Boolean)
}

/**
 * 生成命中片段：围绕首个关键词，左右各扩展 radius 个字符，折叠空白并加省略号。
 * 返回 null 表示没有命中。
 */
export function buildSnippet(text: string, tokens: string[], radius = 60): string | null {
  if (tokens.length === 0) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  const lower = flat.toLowerCase()
  let firstIndex = -1
  for (const token of tokens) {
    const index = lower.indexOf(token)
    if (index === -1) return null
    if (firstIndex === -1 || index < firstIndex) firstIndex = index
  }
  const start = Math.max(0, firstIndex - radius)
  const end = Math.min(flat.length, firstIndex + tokens[0].length + radius)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

/** 计算字段得分：所有 token 都出现才计分；标题权重最高。 */
export function scoreFields(fields: Array<{ text: string; weight: number }>, tokens: string[]): number {
  if (tokens.length === 0) return 0
  let score = 0
  for (const token of tokens) {
    let tokenScore = 0
    for (const field of fields) {
      const lower = normalizeText(field.text)
      let index = 0
      let occurrences = 0
      while ((index = lower.indexOf(token, index)) !== -1) {
        occurrences += 1
        index += token.length
      }
      tokenScore += occurrences * field.weight
    }
    if (tokenScore === 0) return 0
    score += tokenScore
  }
  return score
}

export function buildSearchResponse(input: SearchInput & { tookMs?: number }): SearchResponse & SearchBuildResult {
  const tokens = tokenizeQuery(input.query)
  const limitPerKind = Math.max(1, input.limitPerKind ?? 20)
  const counts: Record<SearchHitKind, number> = { episode: 0, podcast: 0, note: 0, transcript: 0 }
  if (tokens.length === 0) {
    return { query: input.query, hits: [], counts, truncated: false, tookMs: input.tookMs ?? 0 }
  }
  const podcastById = new Map(input.podcasts.map((podcast) => [podcast.id, podcast]))
  const hits: SearchHit[] = []
  let truncated = false

  for (const podcast of input.podcasts) {
    const score = scoreFields(
      [
        { text: podcast.title, weight: 4 },
        { text: podcast.author, weight: 2 },
        { text: podcast.description, weight: 1 }
      ],
      tokens
    )
    if (score > 0) {
      const snippet = buildSnippet([podcast.title, podcast.author, podcast.description].join(' '), tokens) ?? podcast.title
      hits.push({ kind: 'podcast', id: podcast.id, title: podcast.title, subtitle: podcast.author, snippet, score, podcastId: podcast.id })
      counts.podcast += 1
    }
  }

  for (const episode of input.episodes) {
    const podcast = podcastById.get(episode.podcastId)
    const score = scoreFields(
      [
        { text: episode.title, weight: 4 },
        { text: podcast?.title ?? '', weight: 2 },
        { text: episode.description, weight: 1 }
      ],
      tokens
    )
    if (score > 0) {
      const snippet = buildSnippet([episode.title, episode.description].join(' '), tokens) ?? episode.title
      hits.push({
        kind: 'episode',
        id: episode.id,
        title: episode.title,
        subtitle: podcast?.title ?? '',
        snippet,
        score,
        episodeId: episode.id,
        podcastId: episode.podcastId
      })
      counts.episode += 1
    }
  }

  for (const note of input.notes) {
    const episode = input.episodes.find((item) => item.id === note.episodeId)
    const podcast = episode ? podcastById.get(episode.podcastId) : undefined
    const score = scoreFields(
      [
        { text: note.text, weight: 2 },
        { text: note.quoteText ?? '', weight: 3 },
        { text: note.tags.join(' '), weight: 2 },
        { text: episode?.title ?? '', weight: 1 }
      ],
      tokens
    )
    if (score > 0) {
      const snippet = buildSnippet([note.text, note.quoteText ?? ''].join(' '), tokens) ?? note.text
      hits.push({
        kind: 'note',
        id: note.id,
        title: episode?.title ?? '笔记',
        subtitle: podcast ? `${podcast.title} · 笔记` : '笔记',
        snippet,
        score,
        noteId: note.id,
        episodeId: note.episodeId,
        podcastId: episode?.podcastId,
        positionSec: note.positionSec
      })
      counts.note += 1
    }
  }

  for (const doc of input.transcripts) {
    const matched = doc.cues.filter((cue) => tokens.every((token) => normalizeText(cue.text).includes(token)))
    if (matched.length === 0) continue
    const first = matched[0]
    const score = 2 + Math.min(3, matched.length * 0.5)
    const snippet = buildSnippet(first.text, tokens) ?? first.text
    hits.push({
      kind: 'transcript',
      id: `${doc.episodeId}@${Math.round(first.start * 1000)}`,
      title: doc.episodeTitle,
      subtitle: doc.podcastTitle,
      snippet,
      score,
      episodeId: doc.episodeId,
      cueStart: first.start
    })
    counts.transcript += 1
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
  for (const kind of Object.keys(counts) as SearchHitKind[]) {
    if (counts[kind] > limitPerKind) {
      counts[kind] = limitPerKind
      truncated = true
    }
  }
  const limited: SearchHit[] = []
  const perKind = new Map<SearchHitKind, number>()
  for (const hit of hits) {
    const seen = perKind.get(hit.kind) ?? 0
    if (seen >= limitPerKind) {
      truncated = true
      continue
    }
    perKind.set(hit.kind, seen + 1)
    limited.push(hit)
  }
  return { query: input.query, hits: limited, counts, truncated, tookMs: input.tookMs ?? 0 }
}
