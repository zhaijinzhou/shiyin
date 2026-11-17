import { describe, expect, it } from 'vitest'
import { buildOpml, parseOpml, type OpmlExportFolder, type OpmlExportPodcast } from '../src/main/feed/opml'

const OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>我的订阅</title></head>
  <body>
    <outline text="科技">
      <outline text="科技早知道" type="rss" xmlUrl="https://example.com/a.xml" htmlUrl="https://example.com/a"/>
      <outline text="坏链接" type="rss" xmlUrl="ftp://example.com/b.xml"/>
    </outline>
    <outline text="忽左忽右" type="rss" xmlUrl="https://example.com/c.xml"/>
    <outline text="重复" type="rss" xmlUrl="https://example.com/a.xml"/>
  </body>
</opml>`

describe('parseOpml', () => {
  it('递归解析 outline 并保留分组路径', () => {
    const result = parseOpml(OPML)
    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]).toMatchObject({ title: '科技早知道', feedUrl: 'https://example.com/a.xml', category: '科技' })
    expect(result.entries[1]).toMatchObject({ title: '忽左忽右', feedUrl: 'https://example.com/c.xml', category: '' })
    expect(result.skipped).toBe(2) // ftp 链接 + 重复条目
    expect(result.categories).toEqual([['科技']])
  })

  it('多级容器生成 "/" 连接的分组路径', () => {
    const nested = `<opml version="2.0"><body>
      <outline text="科技">
        <outline text="每周更新">
          <outline text="科技早知道" type="rss" xmlUrl="https://example.com/a.xml"/>
        </outline>
      </outline>
    </body></opml>`
    const result = parseOpml(nested)
    expect(result.entries[0].category).toBe('科技/每周更新')
    expect(result.categories).toEqual([['科技', '每周更新']])
  })

  it('空输入返回空结果', () => {
    expect(parseOpml('')).toEqual({ entries: [], skipped: 0, skippedItems: [], categories: [] })
    expect(parseOpml('<not-opml/>')).toEqual({ entries: [], skipped: 0, skippedItems: [], categories: [] })
  })
})

describe('buildOpml', () => {
  const folders: OpmlExportFolder[] = [
    { id: 'fld_tech', name: '科技', parentId: null, sortIndex: 1 },
    { id: 'fld_weekly', name: '每周更新', parentId: 'fld_tech', sortIndex: 1 },
    { id: 'fld_culture', name: '人文', parentId: null, sortIndex: 2 }
  ]
  const podcasts: OpmlExportPodcast[] = [
    { title: '科技早知道', feedUrl: 'https://example.com/tech.xml', siteUrl: '', itunesId: null, folderId: 'fld_weekly' },
    { title: '忽左忽右', feedUrl: 'https://example.com/culture.xml', siteUrl: '', itunesId: null, folderId: 'fld_culture' },
    { title: '未分组节目', feedUrl: 'https://example.com/root.xml', siteUrl: '', itunesId: null, folderId: null }
  ]

  it('按分组层级导出，未分组节目放在根级', () => {
    const xml = buildOpml({ podcasts, folders }, { createdAt: 0 })
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('<outline text="科技">')
    expect(xml).toContain('<outline text="每周更新">')
    // 缩进体现层级
    expect(xml).toMatch(/\n {4}<outline text="科技">/)
    expect(xml).toMatch(/\n {6}<outline text="每周更新">/)
    expect(xml).toMatch(/\n {8}<outline [^>]*xmlUrl="https:\/\/example.com\/tech.xml"/)
    expect(xml).toMatch(/\n {4}<outline [^>]*xmlUrl="https:\/\/example.com\/root.xml"/)
  })

  it('导出的分组结构可被 parseOpml 读回，路径一致', () => {
    const xml = buildOpml({ podcasts, folders }, { createdAt: 0 })
    const parsed = parseOpml(xml)
    expect(parsed.entries).toHaveLength(3)
    const tech = parsed.entries.find((entry) => entry.feedUrl === 'https://example.com/tech.xml')
    expect(tech?.category).toBe('科技/每周更新')
    const culture = parsed.entries.find((entry) => entry.feedUrl === 'https://example.com/culture.xml')
    expect(culture?.category).toBe('人文')
    const root = parsed.entries.find((entry) => entry.feedUrl === 'https://example.com/root.xml')
    expect(root?.category).toBe('')
    // categories 记录实际出现过的分组路径（祖先路径由导入逻辑隐式创建）
    expect(parsed.categories).toEqual([['科技', '每周更新'], ['人文']])
  })

  it('XML 特殊字符被转义', () => {
    const xml = buildOpml({
      podcasts: [{ title: 'A & B', feedUrl: 'https://example.com/a.xml', siteUrl: '', itunesId: null, folderId: null }],
      folders: []
    })
    expect(xml).toContain('A &amp; B')
    expect(parseOpml(xml).entries[0].title).toBe('A & B')
  })
})
