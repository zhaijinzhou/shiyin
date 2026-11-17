import { AppError } from '../lib/errors'
import { fetchResource, decodeXmlBytes } from '../lib/http'
import { parseFeedXml, type ParsedFeed } from './rss'

/**
 * feed 地址发现（REQ-01-007）。
 *
 * 输入可以是：
 * - 直接的 RSS/Atom 地址
 * - 节目主页（解析 <link rel="alternate" type="application/rss+xml">）
 * - Apple Podcasts 链接（提取数字 ID 走 iTunes lookup）
 */

const FEED_LINK_RE = /<link\b[^>]*>/gi
const ANCHOR_RE = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi

export function looksLikeHttpUrl(input: string): boolean {
  try {
    const url = new URL(input.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** 从 Apple Podcasts 链接里提取节目 ID，例如 .../id1494812579。 */
export function extractItunesId(input: string): string | null {
  const match = /\/id(\d{5,})/.exec(input)
  return match ? match[1] : null
}

/** 从 HTML 里找出候选 feed 地址（去重、解析为绝对地址）。 */
export function findFeedLinks(html: string, baseUrl: string): string[] {
  const output: string[] = []
  const push = (raw: string): void => {
    const value = raw.trim().replace(/&amp;/g, '&')
    if (!value) return
    try {
      const absolute = new URL(value, baseUrl).toString()
      if (!/^https?:/i.test(absolute)) return
      if (!output.includes(absolute)) output.push(absolute)
    } catch {
      /* 忽略非法 href */
    }
  }

  for (const match of html.matchAll(FEED_LINK_RE)) {
    const tag = match[0]
    if (/application\/(rss|atom)\+xml/i.test(tag)) {
      const href = /href=["']([^"']+)["']/i.exec(tag)
      if (href) push(href[1])
    }
  }
  for (const match of html.matchAll(ANCHOR_RE)) {
    const href = match[1]
    if (/(feed|rss|\.xml(\?|$)|podcast)/i.test(href) && !/\.(png|jpe?g|webp|css|js)(\?|$)/i.test(href)) {
      push(href)
    }
  }
  return output.slice(0, 12)
}

function looksLikeFeedBody(text: string): boolean {
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 800).toLowerCase()
  return head.startsWith('<?xml') || head.startsWith('<rss') || head.startsWith('<feed') || head.includes('<rdf:rdf')
}

export interface ResolvedFeed {
  feedUrl: string
  parsed: ParsedFeed
}

/**
 * 解析用户输入 → 可订阅的 feed。
 * 解析失败时抛出 AppError，错误码用于界面提示。
 */
export async function resolveFeed(input: string, options: { now?: number } = {}): Promise<ResolvedFeed> {
  const raw = (input ?? '').trim()
  if (!raw) throw new AppError('invalidUrl')
  if (!looksLikeHttpUrl(raw)) throw new AppError('invalidUrl', raw)

  const itunesId = extractItunesId(raw)
  if (itunesId && /podcasts\.apple\.com/i.test(raw)) {
    const lookupUrl = `https://itunes.apple.com/lookup?id=${itunesId}&entity=podcast`
    const resource = await fetchResource(lookupUrl, { timeoutMs: 15_000, maxBytes: 512 * 1024 })
    try {
      const data = JSON.parse(new TextDecoder('utf-8').decode(resource.bytes)) as {
        results?: Array<{ feedUrl?: string }>
      }
      const feedUrl = data.results?.[0]?.feedUrl
      if (feedUrl) {
        return { feedUrl, parsed: await loadFeed(feedUrl, options) }
      }
    } catch {
      /* 回落到普通页面解析 */
    }
  }

  const direct = await tryLoadFeed(raw, options)
  if (direct) return direct

  const page = await fetchResource(raw, { timeoutMs: 20_000, maxBytes: 4 * 1024 * 1024 })
  const html = decodeXmlBytes(page.bytes)
  if (looksLikeFeedBody(html)) {
    const parsed = parseFeedXml(html, { feedUrl: page.finalUrl, now: options.now })
    return { feedUrl: page.finalUrl, parsed }
  }
  const candidates = findFeedLinks(html, page.finalUrl)
  for (const candidate of candidates) {
    const resolved = await tryLoadFeed(candidate, options)
    if (resolved) return resolved
  }
  throw new AppError('noFeedFound', raw)
}

async function tryLoadFeed(feedUrl: string, options: { now?: number }): Promise<ResolvedFeed | null> {
  try {
    const parsed = await loadFeed(feedUrl, options)
    return { feedUrl, parsed }
  } catch {
    return null
  }
}

export async function loadFeed(feedUrl: string, options: { now?: number } = {}): Promise<ParsedFeed> {
  const resource = await fetchResource(feedUrl, { timeoutMs: 25_000, maxBytes: 20 * 1024 * 1024, signal: undefined })
  const text = decodeXmlBytes(resource.bytes)
  if (!looksLikeFeedBody(text)) {
    // 可能是 HTML「节目已迁移」页，继续尝试解析会得到 invalidFeed，语义正确
    throw new AppError('invalidFeed', resource.contentType || 'unknown content type')
  }
  return parseFeedXml(text, { feedUrl: resource.finalUrl || feedUrl, now: options.now })
}

/**
 * 条件加载 feed（REQ-02-007）：带 ETag/Last-Modified 请求；
 * 服务端返回 304 时 `notModified=true` 且不解析内容。
 */
export async function loadFeedConditional(
  feedUrl: string,
  options: { now?: number; etag?: string | null; lastModified?: string | null } = {}
): Promise<{
  notModified: boolean
  parsed?: ParsedFeed
  etag: string | null
  lastModified: string | null
}> {
  const resource = await fetchResource(feedUrl, {
    timeoutMs: 20_000,
    maxBytes: 10 * 1024 * 1024,
    ifNoneMatch: options.etag ?? undefined,
    ifModifiedSince: options.lastModified ?? undefined
  })
  if (resource.notModified) {
    return { notModified: true, etag: resource.etag, lastModified: resource.lastModified }
  }
  const text = decodeXmlBytes(resource.bytes)
  const parsed = parseFeedXml(text, { feedUrl: resource.finalUrl, now: options.now })
  return { notModified: false, parsed, etag: resource.etag, lastModified: resource.lastModified }
}
