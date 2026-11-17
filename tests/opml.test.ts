import { describe, expect, it } from 'vitest'
import { buildOpml, parseOpml } from '../src/main/feed/opml'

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
  it('递归解析 outline 并保留分类', () => {
    const result = parseOpml(OPML)
    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]).toMatchObject({ title: '科技早知道', feedUrl: 'https://example.com/a.xml', category: '科技' })
    expect(result.entries[1]).toMatchObject({ title: '忽左忽右', feedUrl: 'https://example.com/c.xml' })
    expect(result.skipped).toBe(2) // ftp 链接 + 重复条目
  })

  it('空输入返回空结果', () => {
    expect(parseOpml('')).toEqual({ entries: [], skipped: 0 })
    expect(parseOpml('<not-opml/>')).toEqual({ entries: [], skipped: 0 })
  })
})

describe('buildOpml', () => {
  it('导出的 OPML 可被自身解析回来', () => {
    const xml = buildOpml(
      [
        { title: 'A & B', feedUrl: 'https://example.com/a.xml', siteUrl: 'https://example.com/a', itunesId: '1' },
        { title: '节目二', feedUrl: 'https://example.com/b.xml', siteUrl: '', itunesId: null }
      ],
      { createdAt: 0 }
    )
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('A &amp; B')
    const parsed = parseOpml(xml)
    expect(parsed.entries).toHaveLength(2)
    expect(parsed.entries[0].feedUrl).toBe('https://example.com/a.xml')
    expect(parsed.entries[0].title).toBe('A & B')
  })
})
