import { XMLParser } from 'fast-xml-parser'

/**
 * OPML 导入/导出（REQ-02-004 / 02-005）。
 *
 * 只处理订阅列表（outline 的 xmlUrl），分组信息在 v0.1.0 不落库，
 * 但导出时保留 tag 字段，便于 v0.2.0 迁移到文件夹模型。
 */

export interface OpmlEntry {
  title: string
  feedUrl: string
  htmlUrl: string
  category: string
}

export interface OpmlParseResult {
  entries: OpmlEntry[]
  /** 无法识别或缺少 xmlUrl 的 outline 数量。 */
  skipped: number
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  allowBooleanAttributes: true
})

interface OutlineNode {
  '@_text'?: string
  '@_title'?: string
  '@_type'?: string
  '@_xmlUrl'?: string
  '@_htmlUrl'?: string
  '@_category'?: string
  outline?: OutlineNode | OutlineNode[]
}

export function parseOpml(xml: string): OpmlParseResult {
  const trimmed = (xml ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmed) return { entries: [], skipped: 0 }
  let root: unknown
  try {
    root = parser.parse(trimmed)
  } catch {
    return { entries: [], skipped: 0 }
  }
  const body = isNode(root) && isNode(root.opml) && isNode(root.opml.body) ? root.opml.body : null
  if (!body) return { entries: [], skipped: 0 }

  const entries: OpmlEntry[] = []
  let skipped = 0
  const seen = new Set<string>()

  const walk = (node: OutlineNode, parentCategory: string): void => {
    const feedUrl = (node['@_xmlUrl'] ?? '').trim()
    const ownCategory = (node['@_category'] ?? '').trim()
    const label = (node['@_text'] ?? node['@_title'] ?? '').trim()
    // 容器节点（没有 xmlUrl）用它的显示名作为子节点的文件夹名
    const folderName = feedUrl ? '' : label
    const category = ownCategory || parentCategory
    if (feedUrl) {
      if (/^https?:\/\//i.test(feedUrl) && !seen.has(feedUrl)) {
        seen.add(feedUrl)
        entries.push({
          title: label,
          feedUrl,
          htmlUrl: (node['@_htmlUrl'] ?? '').trim(),
          category
        })
      } else {
        skipped += 1
      }
    }
    const children = node.outline === undefined ? [] : Array.isArray(node.outline) ? node.outline : [node.outline]
    const childCategory = ownCategory || folderName || parentCategory
    for (const child of children) {
      if (isNode(child)) walk(child as OutlineNode, childCategory)
    }
  }

  const outlines = body.outline === undefined ? [] : Array.isArray(body.outline) ? body.outline : [body.outline]
  for (const outline of outlines) {
    if (isNode(outline)) walk(outline as OutlineNode, '')
  }
  return { entries, skipped }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export interface OpmlExportPodcast {
  title: string
  feedUrl: string
  siteUrl: string
  itunesId: string | null
}

export function buildOpml(podcasts: OpmlExportPodcast[], options: { title?: string; createdAt?: number } = {}): string {
  const createdAt = new Date(options.createdAt ?? Date.now()).toUTCString()
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(options.title ?? '拾音订阅列表')}</title>`,
    `    <dateCreated>${createdAt}</dateCreated>`,
    '  </head>',
    '  <body>'
  ]
  for (const podcast of podcasts) {
    const attributes = [
      `text="${escapeXml(podcast.title)}"`,
      `title="${escapeXml(podcast.title)}"`,
      'type="rss"',
      `xmlUrl="${escapeXml(podcast.feedUrl)}"`
    ]
    if (podcast.siteUrl) attributes.push(`htmlUrl="${escapeXml(podcast.siteUrl)}"`)
    lines.push(`    <outline ${attributes.join(' ')}/>`)
  }
  lines.push('  </body>', '</opml>', '')
  return lines.join('\n')
}

function isNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
