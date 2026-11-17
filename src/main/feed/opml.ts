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
  /** 所属分组路径（外→内，以 `/` 连接）；根级为空串。 */
  category: string
}

export interface OpmlParseResult {
  entries: OpmlEntry[]
  /** 无法识别或缺少 xmlUrl 的 outline 数量。 */
  skipped: number
  /** 跳过条目明细（REQ-02-006 迁移报告用）。 */
  skippedItems: Array<{ title: string; reason: string }>
  /** 解析到的分组路径集合（外→内），用于导入时预建分组。 */
  categories: string[][]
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
  if (!trimmed) return { entries: [], skipped: 0, skippedItems: [], categories: [] }
  let root: unknown
  try {
    root = parser.parse(trimmed)
  } catch {
    return { entries: [], skipped: 0, skippedItems: [], categories: [] }
  }
  const body = isNode(root) && isNode(root.opml) && isNode(root.opml.body) ? root.opml.body : null
  if (!body) return { entries: [], skipped: 0, skippedItems: [], categories: [] }

  const entries: OpmlEntry[] = []
  const categories: string[][] = []
  const categoryKeys = new Set<string>()
  let skipped = 0
  const skippedItems: Array<{ title: string; reason: string }> = []
  const seen = new Set<string>()

  const rememberCategory = (path: string[]): void => {
    if (path.length === 0) return
    const key = path.join('/')
    if (categoryKeys.has(key)) return
    categoryKeys.add(key)
    categories.push(path)
  }

  const walk = (node: OutlineNode, parentPath: string[]): void => {
    const feedUrl = (node['@_xmlUrl'] ?? '').trim()
    const ownCategory = (node['@_category'] ?? '').trim()
    const label = (node['@_text'] ?? node['@_title'] ?? '').trim()
    // 容器节点（没有 xmlUrl）的显示名就是分组名；@_category 也当作分组路径
    const path = feedUrl
      ? [...parentPath, ...(ownCategory ? ownCategory.split('/').filter(Boolean) : [])]
      : [...parentPath, ...(label ? [label] : []), ...(ownCategory ? ownCategory.split('/').filter(Boolean) : [])]
    if (feedUrl) {
      if (/^https?:\/\//i.test(feedUrl) && !seen.has(feedUrl)) {
        seen.add(feedUrl)
        rememberCategory(path)
        entries.push({
          title: label,
          feedUrl,
          htmlUrl: (node['@_htmlUrl'] ?? '').trim(),
          category: path.join('/')
        })
      } else {
        skipped += 1
        skippedItems.push({
          title: label || feedUrl || '(未命名 outline)',
          reason: seen.has(feedUrl) ? '重复条目（同一 feed 已出现）' : 'feed 地址不是有效的 http(s) URL'
        })
      }
    }
    const children = node.outline === undefined ? [] : Array.isArray(node.outline) ? node.outline : [node.outline]
    for (const child of children) {
      if (isNode(child)) walk(child as OutlineNode, path)
    }
  }

  const outlines = body.outline === undefined ? [] : Array.isArray(body.outline) ? body.outline : [body.outline]
  for (const outline of outlines) {
    if (isNode(outline)) walk(outline as OutlineNode, [])
  }
  return { entries, skipped, skippedItems, categories }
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
  folderId: string | null
}

export interface OpmlExportFolder {
  id: string
  name: string
  parentId: string | null
  sortIndex: number
}

export function buildOpml(
  input: { podcasts: OpmlExportPodcast[]; folders?: OpmlExportFolder[] },
  options: { title?: string; createdAt?: number } = {}
): string {
  const createdAt = new Date(options.createdAt ?? Date.now()).toUTCString()
  const folders = [...(input.folders ?? [])].sort((a, b) => a.sortIndex - b.sortIndex)
  const podcasts = input.podcasts
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXml(options.title ?? '拾音订阅列表')}</title>`,
    `    <dateCreated>${createdAt}</dateCreated>`,
    '  </head>',
    '  <body>'
  ]

  const podcastOutline = (podcast: OpmlExportPodcast, indent: string): string => {
    const attributes = [
      `text="${escapeXml(podcast.title)}"`,
      `title="${escapeXml(podcast.title)}"`,
      'type="rss"',
      `xmlUrl="${escapeXml(podcast.feedUrl)}"`
    ]
    if (podcast.siteUrl) attributes.push(`htmlUrl="${escapeXml(podcast.siteUrl)}"`)
    return `${indent}<outline ${attributes.join(' ')}/>`
  }

  const renderFolder = (folder: OpmlExportFolder, indent: string): void => {
    lines.push(`${indent}<outline text="${escapeXml(folder.name)}">`)
    const inner = `${indent}  `
    for (const child of folders.filter((item) => item.parentId === folder.id)) renderFolder(child, inner)
    for (const podcast of podcasts.filter((item) => item.folderId === folder.id)) {
      lines.push(podcastOutline(podcast, inner))
    }
    lines.push(`${indent}</outline>`)
  }

  for (const folder of folders.filter((item) => !item.parentId || !folders.some((parent) => parent.id === item.parentId))) {
    renderFolder(folder, '    ')
  }
  // 未分组节目保留在根级，保证其他客户端也能读
  for (const podcast of podcasts.filter((item) => !item.folderId)) {
    lines.push(podcastOutline(podcast, '    '))
  }

  lines.push('  </body>', '</opml>', '')
  return lines.join('\n')
}

function isNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
