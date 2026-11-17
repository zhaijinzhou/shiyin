import { describe, expect, it } from 'vitest'
import { parseFeedXml } from '../src/main/feed/rss'

const RSS_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
     xmlns:content="http://purl.org/rss/1.0/modules/content/"
     xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>科技早知道</title>
    <link>https://example.com/show</link>
    <language>zh-cn</language>
    <description>一档科技播客</description>
    <itunes:author>声动活泼</itunes:author>
    <itunes:image href="https://example.com/cover.jpg"/>
    <itunes:explicit>false</itunes:explicit>
    <category>科技</category>
    <category>商业</category>
    <lastBuildDate>Mon, 17 Nov 2025 10:00:00 GMT</lastBuildDate>
    <item>
      <title>第 1 期 &amp; 开场</title>
      <guid isPermaLink="false">ep-001</guid>
      <pubDate>Mon, 17 Nov 2025 10:00:00 GMT</pubDate>
      <description><![CDATA[<p>这是 <b>shownotes</b> &amp; 更多</p><script>bad()</script>]]></description>
      <content:encoded><![CDATA[<p>完整版内容</p>]]></content:encoded>
      <enclosure url="https://example.com/ep1.mp3" length="123456" type="audio/mpeg"/>
      <itunes:duration>1:02:03</itunes:duration>
      <itunes:episode>12</itunes:episode>
      <itunes:season>2</itunes:season>
      <itunes:explicit>yes</itunes:explicit>
      <link>https://example.com/ep1</link>
      <podcast:chapters url="https://example.com/chapters.json" type="application/json+chapters"/>
      <podcast:transcript url="https://example.com/ep1.srt" type="application/srt"/>
    </item>
    <item>
      <title>第 2 期</title>
      <enclosure url="/media/ep2.mp3" type="audio/mpeg"/>
      <pubDate>Tue, 18 Nov 2025 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`

const ATOM_SAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom 播客</title>
  <subtitle>一个 Atom feed</subtitle>
  <author><name>作者</name></author>
  <link rel="alternate" href="https://example.com/"/>
  <updated>2025-11-17T10:00:00Z</updated>
  <entry>
    <title>第一集</title>
    <id>atom-ep-1</id>
    <updated>2025-11-17T10:00:00Z</updated>
    <link rel="enclosure" href="https://example.com/a1.mp3" type="audio/mpeg"/>
    <summary>摘要</summary>
  </entry>
  <entry>
    <title>无音频的条目</title>
    <id>atom-ep-2</id>
    <updated>2025-11-18T10:00:00Z</updated>
  </entry>
</feed>`

describe('parseFeedXml / RSS', () => {
  const feed = parseFeedXml(RSS_SAMPLE, { feedUrl: 'https://example.com/rss', now: 1000 })

  it('解析频道信息', () => {
    expect(feed.title).toBe('科技早知道')
    expect(feed.author).toBe('声动活泼')
    expect(feed.language).toBe('zh-cn')
    expect(feed.imageUrl).toBe('https://example.com/cover.jpg')
    expect(feed.siteUrl).toBe('https://example.com/show')
    expect(feed.categories).toEqual(['科技', '商业'])
    expect(feed.explicit).toBe(false)
  })

  it('解析单集内容并把 HTML 压成纯文本', () => {
    const episode = feed.episodes[0]
    expect(episode.title).toBe('第 1 期 & 开场')
    expect(episode.guid).toBe('ep-001')
    expect(episode.audioUrl).toBe('https://example.com/ep1.mp3')
    expect(episode.fileSize).toBe(123456)
    expect(episode.durationSec).toBe(3723)
    expect(episode.episodeNumber).toBe(12)
    expect(episode.seasonNumber).toBe(2)
    expect(episode.explicit).toBe(true)
    expect(episode.chaptersUrl).toBe('https://example.com/chapters.json')
    expect(episode.transcriptUrl).toBe('https://example.com/ep1.srt')
    // content:encoded 优先于 description（完整 shownotes）
    expect(episode.descriptionText).toBe('完整版内容')
    expect(episode.descriptionText).not.toContain('<')
  })

  it('相对 enclosure 解析为绝对地址', () => {
    expect(feed.episodes[1].audioUrl).toBe('https://example.com/media/ep2.mp3')
  })

  it('探测 Podcasting 2.0 能力', () => {
    expect(feed.podcasting2.chapters).toBe(true)
    expect(feed.podcasting2.transcripts).toBe(true)
    expect(feed.podcasting2.funding).toBe(false)
  })

  it('忽略没有音频的单集', () => {
    expect(feed.episodes).toHaveLength(2)
  })
})

describe('parseFeedXml / Atom', () => {
  const feed = parseFeedXml(ATOM_SAMPLE, { feedUrl: 'https://example.com/atom', now: 0 })
  it('解析 Atom 条目并保留有 enclosure 的条目', () => {
    expect(feed.title).toBe('Atom 播客')
    expect(feed.episodes).toHaveLength(1)
    expect(feed.episodes[0].audioUrl).toBe('https://example.com/a1.mp3')
    expect(feed.episodes[0].guid).toBe('atom-ep-1')
  })
})

describe('parseFeedXml / 失败路径', () => {
  it('HTML 页面抛 invalidFeed', () => {
    expect(() => parseFeedXml('<!doctype html><html><body>404</body></html>', { feedUrl: 'https://x' })).toThrowError(
      /invalidFeed/
    )
  })

  it('空文档抛 invalidFeed', () => {
    expect(() => parseFeedXml('   ', { feedUrl: 'https://x' })).toThrowError(/invalidFeed/)
  })

  it('未知结构抛 invalidFeed', () => {
    expect(() => parseFeedXml('<root><a>1</a></root>', { feedUrl: 'https://x' })).toThrowError(/invalidFeed/)
  })

  it('缺少音频的合法 feed 返回 0 集而不是抛错', () => {
    const feed = parseFeedXml(
      '<?xml version="1.0"?><rss><channel><title>空频道</title><item><title>无附件</title></item></channel></rss>',
      { feedUrl: 'https://x' }
    )
    expect(feed.episodes).toHaveLength(0)
    expect(feed.title).toBe('空频道')
  })
})
