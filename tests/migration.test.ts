import { describe, expect, it } from 'vitest'
import { buildMigrationOpml, detectMigrationFormat, parseMigrationFile } from '../src/main/feed/migration'

const ANTENNA_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>AntennaPod 订阅</title></head>
  <body>
    <outline text="科技">
      <outline text="科技早知道" type="rss" xmlUrl="https://example.com/tech.xml" htmlUrl="https://example.com/tech"/>
      <outline text="无 feed 的节目" type="rss"/>
    </outline>
    <outline text="故事 FM" type="rss" xmlUrl="https://example.com/story.xml" htmlUrl="https://example.com/story"/>
    <outline text="重复条目" type="rss" xmlUrl="https://example.com/tech.xml"/>
  </body>
</opml>`

const POCKET_CASTS_OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.0">
  <head><title>Pocket Casts</title></head>
  <body>
    <outline type="rss" text="Hidden Brain" xmlUrl="https://feeds.example.com/hidden.xml" category="社会/心理"/>
  </body>
</opml>`

describe('客户端迁移格式识别与解析（REQ-02-006）', () => {
  it('识别 OPML 并逐项映射标题/feed/分组，重复 feed 只保留一次', () => {
    const report = parseMigrationFile(ANTENNA_OPML)
    expect(report.format).toBe('opml')
    expect(report.detectedBy).toContain('OPML')
    expect(report.subscriptions).toEqual([
      { title: '科技早知道', feedUrl: 'https://example.com/tech.xml', category: '科技' },
      { title: '故事 FM', feedUrl: 'https://example.com/story.xml', category: '' }
    ])
    // 缺 xmlUrl 的 outline 计入跳过（不写错误数据）
    expect(report.skipped.length).toBeGreaterThanOrEqual(1)
    expect(report.skipped.every((entry) => entry.reason.length > 0)).toBe(true)
  })

  it('识别 Pocket Casts 风格 OPML 的 category 属性', () => {
    const report = parseMigrationFile(POCKET_CASTS_OPML)
    expect(report.subscriptions).toHaveLength(1)
    expect(report.subscriptions[0]).toMatchObject({
      title: 'Hidden Brain',
      feedUrl: 'https://feeds.example.com/hidden.xml',
      category: '社会/心理'
    })
  })

  it('识别 JSON 数组与 podcasts/subscriptions 包装，并报告未映射字段', () => {
    const arrayReport = parseMigrationFile(
      JSON.stringify([
        { title: '节目 A', feedUrl: 'https://example.com/a.xml' },
        { name: '节目 B', url: 'https://example.com/b.xml', folder: '科技' },
        { title: '坏条目', url: 'ftp://example.com/c.xml' }
      ])
    )
    expect(arrayReport.format).toBe('json')
    expect(arrayReport.subscriptions).toHaveLength(2)
    expect(arrayReport.subscriptions[1]).toEqual({ title: '节目 B', feedUrl: 'https://example.com/b.xml', category: '科技' })
    expect(arrayReport.skipped).toEqual([{ title: '坏条目', reason: '缺少 http(s) feed 地址' }])

    const wrapped = parseMigrationFile(
      JSON.stringify({ version: 2, podcasts: [{ title: '节目 A', feed_url: 'https://example.com/a.xml' }] })
    )
    expect(wrapped.subscriptions).toHaveLength(1)
    expect(wrapped.unknownFields).toContain('version')
  })

  it('Apple Podcasts 等无导出格式的文件给出明确原因，不写入数据', () => {
    for (const content of ['', '不是 JSON 的文本内容', '<html><body>Apple Podcasts</body></html>']) {
      const report = parseMigrationFile(content)
      expect(report.format).toBe('unknown')
      expect(report.subscriptions).toHaveLength(0)
      expect(report.skipped).toHaveLength(1)
      expect(report.skipped[0].reason.length).toBeGreaterThan(0)
    }
  })

  it('损坏的 JSON / 结构不支持时安全返回报告而非抛异常', () => {
    const broken = parseMigrationFile('{ "podcasts": [')
    expect(broken.format).toBe('unknown')
    expect(broken.skipped[0].reason).toContain('JSON')

    const noArray = parseMigrationFile(JSON.stringify({ version: 1, data: [] }))
    expect(noArray.format).toBe('unknown')
    expect(noArray.subscriptions).toHaveLength(0)
  })


  it('buildMigrationOpml 生成的 OPML 可被再次解析（分组与特殊字符转义）', () => {
    const report = parseMigrationFile(ANTENNA_OPML)
    const opml = buildMigrationOpml(report.subscriptions)
    const roundTrip = parseMigrationFile(opml)
    expect(roundTrip.format).toBe('opml')
    expect(roundTrip.subscriptions).toHaveLength(report.subscriptions.length)
    expect(roundTrip.subscriptions.map((entry) => entry.feedUrl)).toEqual(
      report.subscriptions.map((entry) => entry.feedUrl)
    )
    // XML 特殊字符被转义后不会破坏结构
    const escaped = buildMigrationOpml([
      { title: 'A&B <C>', feedUrl: 'https://example.com/a.xml?x=1&y=2', category: '' }
    ])
    expect(escaped).toContain('&amp;')
    expect(parseMigrationFile(escaped).subscriptions[0].title).toBe('A&B <C>')
  })

  it('格式嗅探：OPML / JSON / 未知', () => {
    expect(detectMigrationFormat(ANTENNA_OPML)).toBe('opml')
    expect(detectMigrationFormat('[{"feedUrl":"https://x/a.xml"}]')).toBe('json')
    expect(detectMigrationFormat('hello world')).toBe('unknown')
  })
})
