import type { MigrationFormat, MigrationReport, MigrationSubscription } from '@shared/contracts'
import { parseOpml, type OpmlEntry, type OpmlParseResult } from './opml'

/**
 * 其他客户端数据迁移（REQ-02-006）。
 *
 * 支持格式（客户端导出实际可得的公开格式）：
 * - **OPML**：AntennaPod / Pocket Casts / 小宇宙等客户端的订阅导出均为 OPML；
 * - **JSON**：部分工具导出 `{ podcasts: [{ title, feedUrl|url }] }` 或数组形式；
 * - Apple Podcasts 无官方订阅导出文件 → 明确报告「不支持/无导出格式」，不写入错误数据。
 *
 * 解析结果包含**逐项映射报告**：识别出的订阅（标题/feed/分组）、跳过条目及原因、未识别字段。
 */
export type MigrationParseReport = MigrationReport

const UNKNOWN_REPORT = (reason: string): MigrationReport => ({
  format: 'unknown',
  detectedBy: '无法识别',
  subscriptions: [],
  skipped: [{ title: '(整个文件)', reason }],
  unknownFields: []
})

/** 判断文件内容格式（只做嗅探，不抛错）。 */
export function detectMigrationFormat(content: string): MigrationFormat {
  const text = (content ?? '').replace(/^\uFEFF/, '').trim()
  if (!text) return 'unknown'
  if (/^<\?xml/i.test(text) || /^<opml[\s>]/i.test(text) || /<opml[\s>]/i.test(text.slice(0, 800))) return 'opml'
  if (/^[[{]/.test(text)) return 'json'
  return 'unknown'
}

function looksLikeFeedUrl(value: string): boolean {
  return /^https?:\/\/\S+/i.test((value ?? '').trim())
}

interface JsonSubscriptionLike {
  title?: unknown
  name?: unknown
  feedUrl?: unknown
  feed_url?: unknown
  url?: unknown
  category?: unknown
  folder?: unknown
}

function fromJsonSubscription(raw: unknown, index: number): MigrationSubscription | { title: string; reason: string } | null {
  if (!raw || typeof raw !== 'object') {
    return { title: `第 ${index + 1} 项`, reason: '不是对象，无法识别' }
  }
  const item = raw as JsonSubscriptionLike
  const title =
    typeof item.title === 'string' ? item.title : typeof item.name === 'string' ? item.name : `第 ${index + 1} 项`
  const feedCandidate = [item.feedUrl, item.feed_url, item.url].find((value) => typeof value === 'string') as string | undefined
  if (!feedCandidate || !looksLikeFeedUrl(feedCandidate)) {
    return { title, reason: '缺少 http(s) feed 地址' }
  }
  const category =
    typeof item.category === 'string' ? item.category : typeof item.folder === 'string' ? item.folder : ''
  return { title: title.trim(), feedUrl: feedCandidate.trim(), category: category.trim() }
}

/** 解析迁移文件为逐项映射报告（纯函数，可直接单测）。 */
export function parseMigrationFile(content: string): MigrationParseReport {
  const text = (content ?? '').replace(/^\uFEFF/, '').trim()
  const format = detectMigrationFormat(text)
  if (format === 'unknown') {
    return UNKNOWN_REPORT('不支持的文件格式：仅支持客户端导出的 OPML，或包含 podcasts/subscriptions 数组的 JSON')
  }

  if (format === 'opml') {
    const parsed: OpmlParseResult = parseOpml(text)
    if (parsed.entries.length === 0 && parsed.skipped === 0) {
      return UNKNOWN_REPORT('OPML 中没有可识别的 outline（缺少 body 或不是有效 XML）')
    }
    return {
      format: 'opml',
      detectedBy: 'OPML（outline/xmlUrl）',
      subscriptions: parsed.entries.map((entry: OpmlEntry) => ({
        title: entry.title || entry.feedUrl,
        feedUrl: entry.feedUrl,
        category: entry.category
      })),
      skipped: parsed.skippedItems ?? [],
      unknownFields: []
    }
  }

  // JSON：支持数组或被 podcasts/subscriptions/library 包裹的数组
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return UNKNOWN_REPORT('JSON 解析失败（文件可能损坏或不是 UTF-8）')
  }
  let list: unknown[] | null = null
  let wrapperField = ''
  const unknownFields: string[] = []
  if (Array.isArray(data)) {
    list = data
  } else if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['podcasts', 'subscriptions', 'shows', 'library']) {
      if (Array.isArray(record[key])) {
        list = record[key] as unknown[]
        wrapperField = key
        break
      }
    }
    if (!list) return UNKNOWN_REPORT('JSON 中没有 podcasts/subscriptions 数组（字段结构不支持）')
    for (const key of Object.keys(record)) {
      if (key !== wrapperField) unknownFields.push(key)
    }
  }
  if (!list || list.length === 0) {
    return { format: 'json', detectedBy: `JSON（${wrapperField || '数组'}）`, subscriptions: [], skipped: [], unknownFields }
  }
  const subscriptions: MigrationSubscription[] = []
  const skipped: Array<{ title: string; reason: string }> = []
  list.forEach((raw, index) => {
    const mapped = fromJsonSubscription(raw, index)
    if (!mapped) return
    if ('reason' in mapped) skipped.push(mapped)
    else subscriptions.push(mapped)
  })
  return {
    format: 'json',
    detectedBy: `JSON（${wrapperField || '数组'}）`,
    subscriptions,
    skipped,
    unknownFields
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 把迁移解析结果转成标准 OPML，复用既有导入管线（分组创建/去重/失败报告）。
 * 不直接调用订阅 API，保证与「导入 OPML」行为一致。
 */
export function buildMigrationOpml(subscriptions: MigrationSubscription[]): string {
  const outlines = subscriptions
    .map((entry) => {
      const attrs = [
        `text="${escapeXml(entry.title || entry.feedUrl)}"`,
        'type="rss"',
        `xmlUrl="${escapeXml(entry.feedUrl)}"`
      ]
      if (entry.category) attrs.push(`category="${escapeXml(entry.category)}"`)
      return `    <outline ${attrs.join(' ')}/>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>ShiYin migration</title></head>\n  <body>\n${outlines}\n  </body>\n</opml>\n`
}
