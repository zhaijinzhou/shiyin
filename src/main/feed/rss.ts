import { XMLParser } from 'fast-xml-parser'
import { AppError } from '../lib/errors'
import { decodeEntities, htmlToText, parseDateLoose, parseDuration } from '../lib/text'
import type { Podcasting2Flags } from '@shared/contracts'

/**
 * RSS / Atom 解析（ADR-006）。
 *
 * 只负责「XML → 中间模型」，不生成稳定 ID、不写库：
 * 订阅与刷新由 main/feed/service.ts 负责 ID 与去重。
 *
 * 安全：所有文本字段都经过 HTML 剥离，界面只显示纯文本，
 * 杜绝恶意 shownotes 注入（REQ-12 安全要求）。
 */

export interface ParsedEpisode {
  guid: string
  title: string
  descriptionHtml: string
  descriptionText: string
  pubDate: number
  durationSec: number
  audioUrl: string
  fileSize: number
  mimeType: string
  imageUrl: string
  episodeNumber: number | null
  seasonNumber: number | null
  link: string
  chaptersUrl: string
  transcriptUrl: string
  explicit: boolean
}

export interface ParsedFeed {
  feedUrl: string
  title: string
  author: string
  description: string
  imageUrl: string
  siteUrl: string
  language: string
  explicit: boolean
  categories: string[]
  lastBuildAt: number
  podcasting2: Podcasting2Flags
  episodes: ParsedEpisode[]
}

type XmlNode = Record<string, unknown>

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  allowBooleanAttributes: true,
  isArray: (name) => name === 'item' || name === 'entry' || name === 'podcast:transcript'
})

export function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 取节点文本：兼容字符串、数字、带属性的 `#text` 节点。 */
export function textOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (isNode(value)) {
    const text = value['#text']
    if (typeof text === 'string') return text
    if (typeof text === 'number' || typeof text === 'boolean') return String(text)
  }
  return ''
}

function attrOf(value: unknown, name: string): string {
  if (!isNode(value)) return ''
  const attribute = value[`@_${name}`]
  if (typeof attribute === 'string') return attribute
  if (typeof attribute === 'number') return String(attribute)
  return ''
}

/** 标题/作者等短文本：先剥 HTML，再补一次实体解码（部分源双重编码）。 */
function cleanInline(value: unknown): string {
  const raw = textOf(value)
  if (!raw) return ''
  const once = htmlToText(raw).replace(/\s+/g, ' ').trim()
  return once.includes('&') ? decodeEntities(once).trim() : once
}

function cleanBody(value: unknown): { html: string; text: string } {
  const raw = textOf(value)
  if (!raw) return { html: '', text: '' }
  return { html: raw, text: htmlToText(raw) }
}

function toPositiveInt(value: unknown): number | null {
  const raw = textOf(value).trim()
  if (!raw) return null
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parseExplicit(value: unknown): boolean {
  const raw = textOf(value).trim().toLowerCase()
  return raw === 'true' || raw === 'yes' || raw === 'explicit'
}

function absoluteUrl(raw: string, baseUrl: string): string {
  const value = raw.trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  if (/^\/\//.test(value)) return `https:${value}`
  try {
    return new URL(value, baseUrl).toString()
  } catch {
    return ''
  }
}

function findAudioEnclosure(item: XmlNode, baseUrl: string): { url: string; type: string; length: number } {
  const enclosures = asArray(item.enclosure)
  for (const enclosure of enclosures) {
    const url = attrOf(enclosure, 'url')
    const type = attrOf(enclosure, 'type').toLowerCase()
    if (!url) continue
    if (!type || type.startsWith('audio') || type.includes('mpeg') || type.includes('mp4') || type.includes('ogg')) {
      const length = Number.parseInt(attrOf(enclosure, 'length') || '0', 10)
      return { url, type, length: Number.isFinite(length) ? length : 0 }
    }
  }
  // Atom：<link rel="enclosure" href="..." type="audio/mpeg"/>
  for (const link of asArray(item.link)) {
    if (!isNode(link)) continue
    const href = attrOf(link, 'href')
    if (!href) continue
    const rel = attrOf(link, 'rel')
    const type = attrOf(link, 'type').toLowerCase()
    if ((rel === 'enclosure' || type.startsWith('audio')) && /^https?:\/\//i.test(absoluteUrl(href, baseUrl))) {
      const length = Number.parseInt(attrOf(link, 'length') || '0', 10)
      return { url: absoluteUrl(href, baseUrl), type, length: Number.isFinite(length) ? length : 0 }
    }
  }
  // Podcasting 2.0 / media RSS 兜底
  const media = item['media:content']
  const mediaUrl = attrOf(media, 'url')
  if (mediaUrl) {
    const mediaType = attrOf(media, 'type')
    const size = Number.parseInt(attrOf(media, 'fileSize') || attrOf(media, 'length') || '0', 10)
    return { url: absoluteUrl(mediaUrl, baseUrl), type: mediaType, length: Number.isFinite(size) ? size : 0 }
  }
  return { url: '', type: '', length: 0 }
}

function pickTranscriptUrl(item: XmlNode, baseUrl: string): string {
  const transcripts = asArray(item['podcast:transcript'])
  let fallback = ''
  for (const transcript of transcripts) {
    const url = attrOf(transcript, 'url')
    if (!url) continue
    const absolute = absoluteUrl(url, baseUrl)
    if (!absolute) continue
    const type = `${attrOf(transcript, 'type')} ${attrOf(transcript, 'language')}`.toLowerCase()
    if (type.includes('vtt') || type.includes('srt') || type.includes('json')) return absolute
    if (!fallback) fallback = absolute
  }
  return fallback
}

function pickChaptersUrl(item: XmlNode, baseUrl: string): string {
  const chapters = item['podcast:chapters']
  const url = attrOf(chapters, 'url')
  return url ? absoluteUrl(url, baseUrl) : ''
}

function pickImage(node: XmlNode, baseUrl: string): string {
  const itunesImage = attrOf(node['itunes:image'], 'href')
  if (itunesImage) return absoluteUrl(itunesImage, baseUrl)
  const image = node.image
  if (typeof image === 'string') return absoluteUrl(image, baseUrl)
  const imageUrl = attrOf(image, 'href') || textOf(isNode(image) ? image.url : '')
  if (imageUrl) return absoluteUrl(imageUrl, baseUrl)
  return ''
}

function atomLink(node: XmlNode, baseUrl: string, rel?: string): string {
  const links = asArray(node.link)
  for (const link of links) {
    if (!isNode(link)) continue
    const href = attrOf(link, 'href')
    if (!href) continue
    const linkRel = attrOf(link, 'rel')
    if (rel && linkRel !== rel) continue
    return absoluteUrl(href, baseUrl)
  }
  return ''
}

function channelCategories(channel: XmlNode): string[] {
  const output: string[] = []
  for (const category of asArray(channel.category)) {
    const text = cleanInline(isNode(category) ? category['#text'] ?? category : category)
    const label = text || attrOf(category, 'text')
    if (!label) continue
    const normalized = label.replace(/\s+/g, ' ').trim()
    if (normalized && !output.includes(normalized)) output.push(normalized)
  }
  return output.slice(0, 12)
}

function parseEpisodeItem(item: XmlNode, baseUrl: string, channelExplicit: boolean): ParsedEpisode {
  const description = cleanBody(item['content:encoded'] ?? item['description'] ?? item['summary'] ?? item['itunes:summary'])
  const enclosure = findAudioEnclosure(item, baseUrl)
  const title = cleanInline(item.title) || 'Untitled'
  const pubDate = parseDateLoose(item.pubDate ?? item['dc:date'] ?? item.published ?? item.updated, 0)
  const explicitRaw = item['itunes:explicit'] ?? item.explicit
  const explicit = textOf(explicitRaw) ? parseExplicit(explicitRaw) : channelExplicit

  return {
    guid: textOf(item.guid ?? item.id ?? item['atom:id']).trim(),
    title,
    descriptionHtml: description.html,
    descriptionText: description.text,
    pubDate,
    durationSec: parseDuration(item['itunes:duration'] ?? attrOf(item['media:content'], 'duration') ?? ''),
    audioUrl: absoluteUrl(enclosure.url, baseUrl),
    fileSize: enclosure.length,
    mimeType: enclosure.type,
    imageUrl: pickImage(item, baseUrl),
    episodeNumber: toPositiveInt(item['itunes:episode']),
    seasonNumber: toPositiveInt(item['itunes:season']),
    link: absoluteUrl(cleanInline(item.link), baseUrl) || atomLink(item, baseUrl, 'alternate'),
    chaptersUrl: pickChaptersUrl(item, baseUrl),
    transcriptUrl: pickTranscriptUrl(item, baseUrl),
    explicit
  }
}

function parseRss(root: XmlNode, feedUrl: string, now: number): ParsedFeed {
  const channel = isNode(root.channel) ? root.channel : {}
  const channelExplicit = parseExplicit(channel['itunes:explicit'] ?? channel.explicit)
  const items = asArray(channel.item ?? root.item)
  const episodes = items
    .filter((item): item is XmlNode => isNode(item))
    .map((item) => parseEpisodeItem(item, feedUrl, channelExplicit))
    .filter((episode) => episode.audioUrl !== '')

  const author = cleanInline(channel['itunes:author'] ?? channel.author ?? channel['dc:creator'])
  const description = cleanBody(channel['itunes:summary'] ?? channel.description ?? channel.subtitle)
  const imageUrl = pickImage(channel, feedUrl)
  const lastBuildAt = parseDateLoose(channel.lastBuildDate ?? channel.pubDate, 0)

  const podcasting2: Podcasting2Flags = {
    chapters: episodes.some((episode) => episode.chaptersUrl !== ''),
    transcripts: episodes.some((episode) => episode.transcriptUrl !== ''),
    funding: isNode(channel['podcast:funding']) || typeof channel['podcast:funding'] === 'string'
  }

  return {
    feedUrl,
    title: cleanInline(channel.title) || 'Untitled podcast',
    author,
    description: description.text,
    imageUrl,
    siteUrl: absoluteUrl(cleanInline(channel.link), feedUrl) || atomLink(channel, feedUrl, 'alternate'),
    language: cleanInline(channel.language) || cleanInline(channel['dc:language']),
    explicit: channelExplicit,
    categories: channelCategories(channel),
    lastBuildAt: lastBuildAt || (episodes.length > 0 ? Math.max(...episodes.map((episode) => episode.pubDate)) : now),
    podcasting2,
    episodes
  }
}

function parseAtom(root: XmlNode, feedUrl: string, now: number): ParsedFeed {
  const feed = isNode(root.feed) ? root.feed : {}
  const authorNodes = asArray(feed.author)
  const firstAuthor = authorNodes.length > 0 && isNode(authorNodes[0]) ? authorNodes[0] : {}
  const entries = asArray(feed.entry).filter((entry): entry is XmlNode => isNode(entry))
  const explicit = false
  const episodes = entries
    .map((entry) => parseEpisodeItem(entry, feedUrl, explicit))
    .filter((episode) => episode.audioUrl !== '')
  const description = cleanBody(feed.subtitle ?? feed.summary)
  return {
    feedUrl,
    title: cleanInline(feed.title) || 'Untitled podcast',
    author: cleanInline(firstAuthor.name) || cleanInline(feed['itunes:author']),
    description: description.text,
    imageUrl: pickImage(feed, feedUrl),
    siteUrl: atomLink(feed, feedUrl, 'alternate'),
    language: cleanInline(feed.language),
    explicit,
    categories: channelCategories(feed),
    lastBuildAt: parseDateLoose(feed.updated, now),
    podcasting2: {
      chapters: episodes.some((episode) => episode.chaptersUrl !== ''),
      transcripts: episodes.some((episode) => episode.transcriptUrl !== ''),
      funding: isNode(feed['podcast:funding'])
    },
    episodes
  }
}

/** 解析 feed XML。无法识别结构时抛 AppError('invalidFeed')。 */
export function parseFeedXml(xml: string, options: { feedUrl: string; now?: number }): ParsedFeed {
  const now = options.now ?? Date.now()
  const feedUrl = options.feedUrl
  const trimmed = xml.replace(/^\uFEFF/, '').trim()
  if (!trimmed) throw new AppError('invalidFeed', 'empty document')
  // 明显是 HTML 错误页时提前失败，避免 XMLParser 把页面当节点解析
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    throw new AppError('invalidFeed', 'HTML document instead of feed')
  }
  let root: XmlNode
  try {
    const parsed = parser.parse(trimmed) as unknown
    if (!isNode(parsed)) throw new AppError('invalidFeed', 'malformed XML')
    root = parsed
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('invalidFeed', error instanceof Error ? error.message : 'parse error')
  }

  const rdf = isNode(root['rdf:RDF']) ? root['rdf:RDF'] : null
  if (isNode(root.rss) || rdf) {
    const feed = parseRss(isNode(root.rss) ? (root.rss as XmlNode) : (rdf as XmlNode), feedUrl, now)
    if (feed.episodes.length === 0) {
      // 结构合法但没有任何带音频的单集：仍返回频道信息，由调用方决定提示
      return feed
    }
    return feed
  }
  if (isNode(root.feed)) {
    return parseAtom(root, feedUrl, now)
  }
  if (isNode(root.channel)) {
    return parseRss(root, feedUrl, now)
  }
  throw new AppError('invalidFeed', 'unknown feed format')
}
